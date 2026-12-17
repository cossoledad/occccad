package workspace

import (
	"context"
	"encoding/json"
	"fmt"
	"math"
	"slices"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/occccad/occccad/internal/modelcore"
)

type DrawingSuggestionPage struct {
	RevisionID string              `json:"revisionId"`
	Direction  string              `json:"direction"`
	Items      []DrawingSuggestion `json:"items"`
	Total      int                 `json:"total"`
}

func (s *Service) PreviewDrawingSuggestions(ctx context.Context, id, revision, direction string, offset int) (DrawingSuggestionPage, error) {
	var page DrawingSuggestionPage
	if uuid.Validate(revision) != nil || !drawingDirection(direction) || offset < 0 {
		return page, fmt.Errorf("%w: drawing suggestion request", ErrValidation)
	}
	ctx, cancel := context.WithTimeout(ctx, 45*time.Second)
	defer cancel()
	snap, err := s.ReadModelSnapshot(ctx, id, revision)
	if err != nil {
		return page, err
	}
	p, err := s.drawingProjection(ctx, snap, direction)
	if err != nil {
		return page, err
	}
	rows, err := s.suggestionsFor(ctx, snap, p)
	if err != nil {
		return page, err
	}
	if offset > len(rows) {
		return page, fmt.Errorf("%w: drawing suggestion offset", ErrValidation)
	}
	return DrawingSuggestionPage{revision, direction, rows[offset:min(len(rows), offset+256)], len(rows)}, nil
}

func (s *Service) suggestionsFor(ctx context.Context, snap ModelSnapshot, p *PartProjection) ([]DrawingSuggestion, error) {
	key := snap.DocumentID + "/" + snap.RevisionID + "/" + snap.ModelHash + "/" + p.digest + "/" + drawingProjectionPolicy + "/" + modelcore.TopologyNamingPolicyDigest + "/" + evaluatorVersion + "/dimensions-v2"
	rows, err := s.drawingSuggestions.read(ctx, key, 32<<20, func() (*[]DrawingSuggestion, int64, error) {
		var part PartModel
		if err := json.Unmarshal(snap.Model, &part); err != nil {
			return nil, 0, err
		}
		list := dimensionSuggestions(part, p)
		data, err := json.Marshal(list)
		return &list, int64(len(data)*2 + len(list)*480), err
	})
	if err != nil {
		return nil, err
	}
	return *rows, nil
}

func dimensionSuggestions(part PartModel, p *PartProjection) []DrawingSuggestion {
	rows := sketchSuggestions(part, p)
	names := map[string]string{}
	slots := map[string]map[string]modelcore.ParameterDefinition{}
	params := map[string]modelcore.ParameterDefinition{}
	for _, f := range part.Features {
		names[f.ID] = f.Name
	}
	for _, v := range part.Parameters {
		if slots[v.OwnerFeatureID] == nil {
			slots[v.OwnerFeatureID] = map[string]modelcore.ParameterDefinition{}
		}
		slots[v.OwnerFeatureID][v.PropertySlot] = v
		params[v.ParameterID] = v
	}
	curves := map[string][]ProjectionCurve{}
	for _, c := range p.measurementCurves() {
		if c.SupportID == "" || c.Tangent {
			continue
		}
		id := p.sources[c.SupportID].Anchor.FeatureID
		curves[id] = append(curves[id], c)
	}
	for _, f := range part.Features {
		if f.Suppressed || f.ScopeSkipped || f.EvaluationStatus == "FAILED" || f.EvaluationStatus == "BLOCKED" {
			continue
		}
		if linearExtrudeFeature(f) && featureHasDrivingLength(f) && !associatedExtrudeExtent(f.OppositeExtent) && f.OppositeExtent != "THROUGH_ALL" {
			slot, label := "length", "长度"
			second := ""
			if hasSecondLength(f) {
				second = "length2"
				label = "总宽"
			}
			if row, ok := featureMeasurement(f, slots[f.ID], slot, second, label, curves[f.ID], p); ok {
				rows = append(rows, row)
			}
		}
		if f.Type == "HOLE" {
			for _, field := range []struct{ slot, label string }{{"diameter", "孔径"}, {"recessDiameter", "沉孔直径"}, {"depth", "孔深"}} {
				if field.slot == "depth" && (f.Extent != "BLIND" || f.DrillTipAngle != 0 && f.DepthConvention != "CYLINDER") {
					continue
				}
				if row, ok := featureMeasurement(f, slots[f.ID], field.slot, "", field.label, curves[f.ID], p); ok {
					rows = append(rows, row)
				}
			}
		}
	}
	used := map[string]bool{}
	for i, r := range rows {
		if r.Source.SecondParameterID == "" {
			used[r.Source.ParameterID] = true
		}
		if expr := params[r.Source.ParameterID].Source.Expression; expr != nil {
			rows[i].Expression = expr.SourceText
		}
	}
	// Non-geometric quantities remain searchable, never valid dimension operands.
	for _, v := range part.Parameters {
		if used[v.ParameterID] {
			continue
		}
		if v.ParameterID == "" {
			continue
		}
		label := v.DisplayName
		if label == "" {
			label = map[string]string{"length": "长度", "length2": "第二侧长度", "startOffset": "起始偏移", "depth": "孔深", "diameter": "孔径", "recessDiameter": "沉孔直径"}[v.PropertySlot]
		}
		if label == "" {
			label = v.Label
		}
		if label == "" {
			label = v.Key
		}
		feature := names[v.OwnerFeatureID]
		if feature == "" {
			feature = "参数"
		}
		row := DrawingSuggestion{Source: DrawingDimensionSource{FeatureID: v.OwnerFeatureID, ParameterID: v.ParameterID}, FeatureName: feature, Kind: "PARAMETER", Name: feature + " · " + label, Unit: v.DisplayUnit, Reason: "参数无可用尺寸支撑", Unavailable: true}
		if q := v.EvaluatedValue; q != nil {
			if unit, err := modelcore.NewQuantity(1, v.DisplayUnit); err == nil && unit.Dimension == q.Dimension && unit.SIValue > 0 {
				row.Value = q.SIValue / unit.SIValue
				row.Unavailable = false
			}
		}
		if v.Source.Expression != nil {
			row.Expression = v.Source.Expression.SourceText
		}
		rows = append(rows, row)
	}
	return rows
}

// Candidate identity starts at the driving slot, never at an equal length.
// Only named axial generators or the same profile's two cap boundaries
// can witness an extrusion span. Verify the finite, projected result last.
func featureMeasurement(f Feature, slots map[string]modelcore.ParameterDefinition, slot, second, label string, curves []ProjectionCurve, p *PartProjection) (DrawingSuggestion, bool) {
	v := slots[slot]
	length := func(v modelcore.ParameterDefinition) float64 {
		if v.ParameterID == "" || v.OwnerFeatureID != f.ID || v.EvaluatedValue == nil || v.EvaluatedValue.Dimension != modelcore.LengthDimension || v.Role == "MEASURED" {
			return 0
		}
		return v.EvaluatedValue.SIValue * 1000
	}
	row := DrawingSuggestion{FeatureName: f.Name, Source: DrawingDimensionSource{FeatureID: f.ID, ParameterID: v.ParameterID}, Name: f.Name + " · " + label, Kind: "LENGTH", Value: length(v), Unit: "mm"}
	if row.Value <= 0 || math.IsInf(row.Value, 0) {
		return row, false
	}
	if second != "" {
		w := slots[second]
		if length(w) <= 0 || math.IsInf(row.Value+length(w), 0) {
			return row, false
		}
		row.Source.SecondParameterID = w.ParameterID
		row.Value += length(w)
	}
	diameter := slot == "diameter" || slot == "recessDiameter"
	if diameter {
		row.Kind = "DIAMETER"
	}
	row.Reason = "没有可验证的正投影支撑"
	if p.Direction == "ISO" {
		return row, true
	}
	type witness struct {
		first, second string
		hidden        bool
	}
	type boundary struct{ region, edge string }
	start, end := map[boundary][]ProjectionCurve{}, map[boundary][]ProjectionCurve{}
	var options []witness
	matches := func(value float64) bool { return math.Abs(value-row.Value) <= 1e-6*math.Max(1, row.Value) }
	for _, c := range curves {
		id := c.SupportID
		ref := p.sources[id].Anchor
		key := ref.OutputSlot
		if ref.FeatureID != f.ID || len(ref.SourceIDs) == 0 {
			continue
		}
		var k boundary
		if len(ref.SourceIDs) == 2 {
			k = boundary{ref.SourceIDs[0], ref.SourceIDs[1]}
		}
		first := k.edge != "" && key == "START_BOUNDARY_FROM_PROFILE_EDGE/"+k.edge
		last := k.edge != "" && key == "END_BOUNDARY_FROM_PROFILE_EDGE/"+k.edge
		if diameter {
			valid := slot == "diameter" && (first || last) || slot == "recessDiameter" && (key == "HOLE_COUNTERBORE_MOUTH" || key == "HOLE_COUNTERSINK_MOUTH" || key == "HOLE_COUNTERBORE_SHOULDER_OUTER")
			if valid && c.Kind == "CIRCLE" && matches(2*c.Radius) {
				options = append(options, witness{id, "", c.Hidden})
			}
			continue
		}
		e := p.shapes[id]
		if e.Kind != "LINE" || e.Start == nil || e.End == nil {
			continue
		}
		if first {
			start[k] = append(start[k], c)
		} else if last {
			end[k] = append(end[k], c)
		} else if strings.HasPrefix(key, "VERTICAL_FROM_PROFILE_ENDPOINTS/") || k.edge != "" && key == "SIDE_FROM_PROFILE_EDGE/"+k.edge && p.branches[id] != "" {
			if matches(drawLength(drawingVector(*e.Start, *e.End))) {
				options = append(options, witness{id, "", c.Hidden})
			}
		}
	}
	for k, a := range start {
		b := end[k]
		if len(a) != 1 || len(b) != 1 {
			continue
		}
		left, right := a[0].SupportID, b[0].SupportID
		g, err := drawingMeasure(DrawingDimension{Kind: "DISTANCE", EntityID: left, SecondID: right}, p.shapes[left], p.shapes[right])
		if err == nil && g.Kind == "LINE" && matches(drawLength(drawingVector(*g.Start, *g.End))) {
			options = append(options, witness{left, right, a[0].Hidden || b[0].Hidden})
		}
	}
	if len(options) == 0 {
		return row, true
	}
	slices.SortFunc(options, func(a, b witness) int {
		if a.hidden != b.hidden {
			if a.hidden {
				return 1
			}
			return -1
		}
		if (a.second == "") != (b.second == "") {
			if a.second == "" {
				return -1
			}
			return 1
		}
		return strings.Compare(a.first, b.first)
	})
	chosen := options[0]
	row.EntityID, row.SecondID, row.Hidden = chosen.first, chosen.second, chosen.hidden
	if chosen.second != "" {
		row.Kind = "DISTANCE"
	}
	for _, opt := range options {
		if opt.second == "" {
			row.Equivalent = append(row.Equivalent, opt.first)
		}
	}
	row.Reason = ""
	return row, true
}
