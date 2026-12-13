package workspace

import (
	"encoding/json"
	"fmt"
	"github.com/occccad/occccad/internal/modelcore"
	"math"
)

const typeReplacePlaneReferences = "occccad://part/reference/plane/replace"

type PlaneReplacement struct {
	From       string   `json:"from"`
	To         string   `json:"to"`
	FeatureIDs []string `json:"featureIds"`
}

// Replace named plane roles only. A face or an unresolved topology reference
// is never promoted to a datum reference by this operation.
func replaceFeaturePlane(f *Feature, from string, to DatumPlane) bool {
	changed := false
	replace := func(id *string) {
		if *id == from {
			*id = to.ID
			changed = true
		}
	}
	if f.Sketch != nil {
		support := &f.Sketch.Support
		if support.Type == "DATUM_PLANE" && support.DatumPlaneID == from {
			support.DatumPlaneID = to.ID
			support.Plane = to.Plane
			changed = true
		}
		for i := range f.Sketch.Patterns {
			replace(&f.Sketch.Patterns[i].MirrorPlaneID)
		}
		return changed
	}
	replace(&f.TerminationPlaneID)
	replace(&f.OppositePlaneID)
	replace(&f.NeutralPlaneID)
	if f.Pattern != nil {
		replace(&f.Pattern.MirrorPlaneID)
	}
	if f.Geometry != nil {
		for i := range f.Geometry.Inputs {
			replace(&f.Geometry.Inputs[i].PlaneID)
		}
		if f.Geometry.Curve != nil {
			replace(&f.Geometry.Curve.FramePlaneID)
		}
	}
	return changed
}

func applyPlaneReplacement(raw, payload json.RawMessage) (json.RawMessage, modelcore.ChangeSet, error) {
	var m, before PartModel
	var p PlaneReplacement
	var set modelcore.ChangeSet
	if err := json.Unmarshal(payload, &p); err != nil {
		return nil, set, err
	}
	if err := json.Unmarshal(raw, &m); err != nil {
		return nil, set, err
	}
	if err := json.Unmarshal(raw, &before); err != nil {
		return nil, set, err
	}
	normalizePartModel(&m)
	normalizePartModel(&before)
	planes := map[string]DatumPlane{}
	for _, v := range m.DatumPlanes {
		if v.EvaluationStatus == "" {
			planes[v.ID] = v
		}
	}
	a, b := planes[p.From], planes[p.To]
	if a.ID == "" || b.ID == "" || a.ID == b.ID || len(p.FeatureIDs) == 0 || len(p.FeatureIDs) > 256 {
		return nil, set, fmt.Errorf("%w: 请选择两个有效的不同基准面和 1 至 256 个使用者", ErrValidation)
	}
	dot := func(u, v [3]float64) float64 { return u[0]*v[0] + u[1]*v[1] + u[2]*v[2] }
	same := func(u, v [3]float64) bool {
		return dot(u, v) > 0 && dot(u, v) >= (1-1e-10)*math.Sqrt(dot(u, u)*dot(v, v))
	}
	if !same(a.Normal, b.Normal) {
		return nil, set, fmt.Errorf("%w: 替换基准面的法向必须一致", ErrValidation)
	}
	selected := map[string]bool{}
	for _, id := range p.FeatureIDs {
		selected[id] = true
	}
	for i := range m.Features {
		f := &m.Features[i]
		if !selected[f.ID] {
			continue
		}
		if f.Suppressed || featureUnavailable(*f) || !replaceFeaturePlane(f, p.From, b) {
			return nil, set, fmt.Errorf("%w: %s 的引用已变化或不可用", ErrValidation, f.Name)
		}
		old := before.Features[i]
		var prior, next any = featureHistoryDefinition(old), featureHistoryDefinition(*f)
		slot := "entity"
		if f.Sketch != nil {
			if !same(a.UDirection, b.UDirection) {
				return nil, set, fmt.Errorf("%w: %s 的草图横轴方向不一致", ErrValidation, f.Name)
			}
			prior, next, slot = *old.Sketch, *f.Sketch, "sketch.model"
		}
		change, err := modelcore.NewChange(modelcore.ChangeUpdate, modelcore.PropertyAddress{EntityID: f.ID, SlotID: slot}, prior, next)
		if err != nil {
			return nil, set, err
		}
		set.Changes = append(set.Changes, change)
		set.ImpactSeeds = append(set.ImpactSeeds, modelcore.DependencyKey("feature:"+f.ID))
	}
	if len(set.Changes) != len(p.FeatureIDs) {
		return nil, set, fmt.Errorf("%w: 使用者不存在或重复", ErrValidation)
	}
	graph, _, err := buildPartEvaluation(m, "", "", set.ImpactSeeds, nil)
	if err != nil {
		return nil, set, err
	}
	if err = validateDatumFeatureOrder(m, graph); err != nil {
		return nil, set, err
	}
	out, err := json.Marshal(m)
	return out, set, err
}
