package workspace

import (
	"context"
	"encoding/json"
	"fmt"
	"slices"
	"strings"

	"github.com/occccad/occccad/internal/geometry"
	"github.com/occccad/occccad/internal/modelcore"
)

// GeometryKey is a derived result frozen with the Revision, not a mutable
// business property. Body commands/history compare only the definition.
type BodyDisplayFallback struct {
	GeometryKey     string `json:"geometryKey"`
	SourceVersionID string `json:"sourceVersionId"`
}

type PartBody struct {
	Appearance         *SurfaceAppearance   `json:"appearance,omitempty"`
	DisplayFallback    *BodyDisplayFallback `json:"displayFallback,omitempty"`
	Consumed           bool                 `json:"consumed,omitempty"`
	CreatedByFeatureID string               `json:"createdByFeatureId,omitempty"`
	Order              int                  `json:"order"`
	ID                 string               `json:"id"`
	Name               string               `json:"name"`
	Visible            bool                 `json:"visible"`
	GeometryKey        string               `json:"geometryKey,omitempty"`
}

func bodyDefinition(b PartBody) PartBody {
	b.GeometryKey = ""
	b.Consumed = false
	b.DisplayFallback = nil
	return b
}
func bodyIndex(m PartModel, id string) int {
	return slices.IndexFunc(m.Bodies, func(b PartBody) bool { return b.ID == id })
}
func normalizeBodies(m *PartModel) {
	if m.Bodies == nil {
		m.Bodies = []PartBody{{ID: "body-main", Name: "Body.1", Visible: true}}
	}
	if m.ActiveBodyID == "" && len(m.Bodies) > 0 {
		m.ActiveBodyID = m.Bodies[0].ID
	}
	for i := range m.Bodies {
		m.Bodies[i].Consumed = bodyConsumed(*m, m.Bodies[i].ID)
		if m.Bodies[i].Order == 0 {
			m.Bodies[i].Order = i + 1
		}
	}
	for i := range m.Features {
		if m.Features[i].Order == 0 {
			m.Features[i].Order = i + 1
		}
		if m.Features[i].BodyID == "" && m.Features[i].GeometricalSetID == "" && m.Features[i].Type != "GEOMETRY" {
			m.Features[i].BodyID = m.ActiveBodyID
		}
	}
}
func nextBodyName(m PartModel) string {
	for n := 1; ; n++ {
		name := fmt.Sprintf("Body.%d", n)
		if !slices.ContainsFunc(m.Bodies, func(b PartBody) bool { return b.Name == name }) {
			return name
		}
	}
}
func bodyModel(m PartModel, id string) PartModel {
	out := m
	out.Features = nil
	out.Bodies = make([]PartBody, 0, 1)
	out.ActiveBodyID = id
	needed := map[string]bool{}
	for _, f := range m.Features {
		if f.BodyID == id {
			if f.HoleGroup != nil {
				needed[f.HoleGroup.SketchID] = true
			}
			for _, p := range holePositions(f) {
				if p.SketchID != "" {
					needed[p.SketchID] = true
				}
			}
			for _, section := range f.Sections {
				needed[section.SketchID] = true
			}
			if f.Profile != "" {
				needed[f.Profile] = true
			}
			if axis := strings.Split(f.AxisEntityID, ":"); len(axis) == 3 && axis[0] == "SKETCH_LINE" {
				needed[axis[1]] = true
			}
		}
	}
	// Spatial members carry a transitive dependency on their evaluated seed.
	for i := len(m.Features) - 1; i >= 0; i-- {
		f := m.Features[i]
		if (f.BodyID == id || needed[f.ID]) && f.Sketch != nil {
			for _, p := range f.Sketch.Patterns {
				for _, ref := range patternReferenceFeatures(p.PatternDefinition) {
					needed[ref] = true
				}
			}
		}
		if (f.BodyID == id || needed[f.ID]) && f.Pattern != nil {
			for _, seed := range patternSeeds(f.Pattern) {
				needed[seed.Source.FeatureID] = true
				if seed.StartFeatureID != "" {
					needed[seed.StartFeatureID] = true
				}
			}
			for _, ref := range patternReferenceFeatures(f.Pattern.PatternDefinition) {
				needed[ref] = true
			}
			if axis := strings.Split(f.Pattern.AxisEntityID, ":"); len(axis) == 3 && axis[0] == "SKETCH_LINE" {
				needed[axis[1]] = true
			}
		}
	}
	for _, f := range m.Features {
		if f.BodyID == id || needed[f.ID] {
			out.Features = append(out.Features, f)
		}
	}
	if i := bodyIndex(m, id); i >= 0 {
		out.Bodies = append(out.Bodies, m.Bodies[i])
	}
	return out
}

// A Body artifact may also contain sketches borrowed as inputs by features in
// this Body. Only these IDs are display-owned here in a Product occurrence.
func ownedSketchIDs(m PartModel, bodyID string) []string {
	var ids []string
	for _, feature := range m.Features {
		if feature.BodyID == bodyID && (feature.Sketch != nil || feature.Type == "SKETCH_PATTERN") {
			ids = append(ids, feature.ID)
		}
	}
	return ids
}
func (s *Service) evaluatePartBodies(ctx context.Context, requestID string, m *PartModel) error {
	normalizePartModel(m)
	for i := range m.Features {
		if !needsPartNode(ctx, "feature:"+m.Features[i].ID) {
			continue
		}
		m.Features[i].EvaluationStatus = ""
		if m.Features[i].Suppressed {
			m.Features[i].EvaluationStatus = "SUPPRESSED"
		}
		m.Features[i].Diagnostic = ""
	}
	var failure error
	if len(m.RetiredReferences) > 0 {
		graph, _, err := buildPartEvaluation(*m, "", "", nil, nil)
		if err != nil {
			return err
		}
		blocked := markRetiredReferenceFailures(m, graph)
		for _, datum := range m.DatumPoints {
			if blocked[modelcore.DependencyKey("datum:"+datum.ID)] {
				failure = fmt.Errorf("INPUT_REFERENCE_MISSING: %s", retiredReferenceNames(*m))
			}
		}
		for _, datum := range m.DatumPlanes {
			if blocked[modelcore.DependencyKey("datum:"+datum.ID)] {
				failure = fmt.Errorf("INPUT_REFERENCE_MISSING: %s", retiredReferenceNames(*m))
			}
		}
		for _, datum := range m.DatumAxes {
			if blocked[modelcore.DependencyKey("datum:"+datum.ID)] {
				failure = fmt.Errorf("INPUT_REFERENCE_MISSING: %s", retiredReferenceNames(*m))
			}
		}
		for _, f := range m.Features {
			if blocked[modelcore.DependencyKey("feature:"+f.ID)] && !f.Suppressed {
				failure = fmt.Errorf("INPUT_REFERENCE_MISSING: %s", retiredReferenceNames(*m))
				break
			}
		}
	}
	for _, f := range m.Features {
		if f.Sketch == nil || f.Suppressed {
			continue
		}
		if f.Sketch.Support.Status == "BLOCKED" && f.Sketch.Support.DiagnosticCode == "SUPPORT_UPSTREAM_FAILED" {
			cause := f.Sketch.Support.Diagnostic
			matches := featureFailurePattern.FindAllStringSubmatch(cause, -1)
			if len(matches) > 0 {
				markSolidFailure(m, matches[len(matches)-1][1], cause)
				if failure == nil {
					failure = fmt.Errorf("%s", cause)
				}
			}
			continue
		}
		diagnostic := ""
		if f.Sketch.Support.Status == "FAILED_SUPPORT" {
			diagnostic = "FAILED_SUPPORT: " + f.Sketch.Support.DiagnosticCode + ": " + f.Sketch.Support.Diagnostic
		}
		for _, e := range f.Sketch.ExternalGeometry {
			if diagnostic == "" && e.Status == "UNRESOLVED_EXTERNAL" && f.Sketch.Support.Status != "BLOCKED" {
				diagnostic = "UNRESOLVED_EXTERNAL: " + e.DiagnosticCode + ": " + e.Diagnostic
			}
		}
		if diagnostic != "" {
			markSolidFailure(m, f.ID, diagnostic)
			if failure == nil {
				failure = fmt.Errorf("%s", diagnostic)
			}
		}
	}
	for i := range m.Features {
		if m.Features[i].Type != "GEOMETRY" {
			continue
		}
		if !needsPartNode(ctx, "feature:"+m.Features[i].ID) {
			continue
		}
		m.Features[i].Result = nil
		if m.Features[i].Suppressed || m.Features[i].EvaluationStatus == "BLOCKED" || m.Features[i].EvaluationStatus == "FAILED" {
			continue
		}
		if _, err := s.evaluateGeometricFeature(ctx, requestID+"/geometry/"+m.Features[i].ID, m, m.Features[i].ID); err != nil {
			markSolidFailure(m, m.Features[i].ID, err.Error())
			if failure == nil {
				failure = err
			}
		}
	}
	var stageGraph *modelcore.DependencyGraph
	order := make([]int, len(m.Bodies))
	for i := range order {
		order[i] = i
	}
	if partConsumesMeasurementOutputs(*m) {
		var err error
		stageGraph, _, err = buildPartEvaluation(*m, "", "", nil, nil)
		if err != nil {
			return err
		}
		order = measurementBodyOrder(*m, stageGraph)
	}
	for _, i := range order {
		if !needsPartBody(ctx, m.Bodies[i].ID) {
			continue
		}
		if stageGraph != nil {
			if err := validateAndResolvePartParameters(m); err != nil {
				return err
			}
			blocked := derivedBlockedFeatures(*m, stageGraph)
			for j := range m.Features {
				if m.Features[j].BodyID == m.Bodies[i].ID && blocked[m.Features[j].ID] {
					m.Features[j].EvaluationStatus = "BLOCKED"
					m.Features[j].Diagnostic = ErrDerivedInputUpdateRequired.Error() + ": update the source measurement"
					if failure == nil {
						failure = fmt.Errorf("%w: %s", ErrDerivedInputUpdateRequired, m.Features[j].ID)
					}
				}
			}
		}
		blockedBody := false
		for _, f := range m.Features {
			if f.BodyID == m.Bodies[i].ID && isBodyFeature(f.Type) && (f.EvaluationStatus == "FAILED" || f.EvaluationStatus == "BLOCKED") {
				blockedBody = true
			}
		}
		if blockedBody {
			m.Bodies[i].GeometryKey = ""
			m.Bodies[i].DisplayFallback = nil
			continue
		}
		// Each Body in this ordered evaluation runs once. Recursive stage reads
		// use evaluateBody's request-local memo with their own frozen scope.
		key, err := s.buildBody(ctx, requestID+"/body/"+m.Bodies[i].ID, bodyModel(*m, m.Bodies[i].ID), *m)
		m.Bodies[i].GeometryKey = ""
		m.Bodies[i].DisplayFallback = nil
		if err != nil {
			matches := featureFailurePattern.FindAllStringSubmatch(err.Error(), -1)
			var match []string
			if len(matches) > 0 {
				match = matches[len(matches)-1]
			}
			if len(match) != 2 {
				return err
			}
			if failure == nil {
				failure = err
			}
			markSolidFailure(m, match[1], err.Error())
			continue
		}
		m.Bodies[i].GeometryKey = key
	}
	if stageGraph != nil {
		if err := validateAndResolvePartParameters(m); err != nil {
			return err
		}
	}
	if failure != nil {
		downstream := suppressionDescendants(*m)
		if len(downstream) > 0 {
			for i := range m.Bodies {
				body := &m.Bodies[i]
				if !needsPartBody(ctx, body.ID) || body.GeometryKey != "" {
					continue
				}
				first := -1
				for j, f := range m.Features {
					if f.BodyID != body.ID || !isBodyFeature(f.Type) || !featureUnavailable(f) {
						continue
					}
					if !downstream[modelcore.DependencyKey("feature:"+f.ID)] {
						first = -1
						break
					}
					if first < 0 {
						first = j
					}
				}
				if first < 0 {
					continue
				}
				// Replay only material which actually exists in this revision.
				prefix := *m
				prefix.Features = m.Features[:first:first]
				hasMaterial := false
				for _, f := range prefix.Features {
					if f.BodyID == body.ID && isBodyFeature(f.Type) && !f.Suppressed {
						hasMaterial = true
						break
					}
				}
				if hasMaterial {
					key, err := s.evaluateBodyPrefix(ctx, requestID+"/available/"+body.ID, prefix, body.ID, true)
					if err != nil {
						return err
					}
					body.GeometryKey = key
				}
			}
		}
		return &solidEvaluationFailure{cause: failure}
	}
	return nil
}
func (s *Service) evaluateBodyPrefix(ctx context.Context, requestID string, m PartModel, bodyID string, display ...bool) (string, error) {
	if bodyID == "" {
		bodyID = m.ActiveBodyID
	}
	options := geometry.PartRuntime(ctx)
	options.ExactOnly = len(display) == 0 || !display[0]
	return s.buildBody(geometry.WithPartRuntime(withEvaluationRuntime(ctx), options), requestID, bodyModel(m, bodyID), m)
}
func (s *Service) bodyArtifacts(ctx context.Context, m PartModel) (map[string]Artifact, error) {
	result := map[string]Artifact{}
	for _, b := range m.Bodies {
		key := b.GeometryKey
		if key == "" && b.DisplayFallback != nil {
			key = b.DisplayFallback.GeometryKey
		}
		if key == "" {
			continue
		}
		a, err := s.loadArtifact(ctx, key)
		if err != nil {
			return nil, err
		}
		a.BodyID = b.ID
		if b.GeometryKey == "" {
			a = fallbackVisualArtifact(a)
		}
		result[key] = a
	}
	for _, f := range m.Features {
		if f.Result == nil || f.Result.GeometryKey == "" || f.Suppressed {
			continue
		}
		a, err := s.loadArtifact(ctx, f.Result.GeometryKey)
		if err != nil {
			return nil, err
		}
		a.Result = geometryResultReference(f)
		a.GeometryDomain = f.Result.Domain
		result[a.GeometryKey] = a
	}
	return result, nil
}

const typeBodyCommand = "occccad://part/body/change"

type bodyCommand struct {
	Action  string `json:"action"`
	BodyID  string `json:"bodyId"`
	Name    string `json:"name"`
	Visible bool   `json:"visible"`
}

func applyBodyCommand(modelJSON, payloadJSON json.RawMessage) (json.RawMessage, modelcore.ChangeSet, error) {
	var m PartModel
	var p bodyCommand
	if err := json.Unmarshal(modelJSON, &m); err != nil {
		return nil, modelcore.ChangeSet{}, err
	}
	if err := json.Unmarshal(payloadJSON, &p); err != nil {
		return nil, modelcore.ChangeSet{}, err
	}
	if p.Action == "DELETE" {
		return applyPartObjectDeletion(modelJSON, deleteNodesPayload{Targets: []deleteNodePayload{{TargetKind: "BODY", TargetID: p.BodyID}}})
	}
	normalizePartModel(&m)
	beforeActive := m.ActiveBodyID
	beforeParams := append([]modelcore.ParameterDefinition(nil), m.Parameters...)
	var before, after any
	var changes []modelcore.ModelChange
	index := bodyIndex(m, p.BodyID)
	if p.Action == "CREATE" {
		if index >= 0 || p.BodyID == "" {
			return nil, modelcore.ChangeSet{}, fmt.Errorf("%w: invalid Body identity", ErrValidation)
		}
		if strings.TrimSpace(p.Name) == "" {
			p.Name = nextBodyName(m)
		}
		order := 1
		for _, b := range m.Bodies {
			if b.Order >= order {
				order = b.Order + 1
			}
		}
		b := PartBody{Order: order, ID: p.BodyID, Name: p.Name, Visible: true}
		m.Bodies = append(m.Bodies, b)
		after = b
		m.ActiveBodyID = b.ID
	} else {
		if index < 0 {
			return nil, modelcore.ChangeSet{}, fmt.Errorf("%w: Body does not exist", ErrValidation)
		}
		before = bodyDefinition(m.Bodies[index])
		switch p.Action {
		case "RENAME":
			if strings.TrimSpace(p.Name) == "" {
				return nil, modelcore.ChangeSet{}, fmt.Errorf("%w: Body name required", ErrValidation)
			}
			m.Bodies[index].Name = p.Name
		case "ACTIVATE":
			m.ActiveBodyID = p.BodyID
		case "VISIBILITY":
			m.Bodies[index].Visible = p.Visible
		default:
			return nil, modelcore.ChangeSet{}, fmt.Errorf("%w: invalid Body action", ErrValidation)
		}
		if p.Action != "DELETE" {
			after = bodyDefinition(m.Bodies[index])
		}
	}
	if p.Action != "ACTIVATE" {
		kind := modelcore.ChangeUpdate
		if before == nil {
			kind = modelcore.ChangeCreate
		}
		if after == nil {
			kind = modelcore.ChangeDelete
		}
		c, _ := modelcore.NewChange(kind, modelcore.PropertyAddress{EntityID: p.BodyID, SlotID: "body.entity"}, before, after)
		changes = append(changes, c)
	}
	if beforeActive != m.ActiveBodyID {
		c, _ := modelcore.NewChange(modelcore.ChangeUpdate, modelcore.PropertyAddress{EntityID: "part", SlotID: "active-body"}, beforeActive, m.ActiveBodyID)
		changes = append(changes, c)
	}
	changes, seeds := appendParameterLifecycleChanges(changes, []modelcore.DependencyKey{modelcore.DependencyKey("body:" + p.BodyID)}, beforeParams, m.Parameters)
	data, _ := json.Marshal(m)
	return data, modelcore.ChangeSet{Changes: changes, ImpactSeeds: seeds}, nil
}

func previewBodyID(payload json.RawMessage, m PartModel) string {
	var p struct {
		Feature    Feature  `json:"feature"`
		FeatureID  string   `json:"featureId"`
		FeatureIDs []string `json:"featureIds"`
		SketchID   string   `json:"sketchId"`
	}
	_ = json.Unmarshal(payload, &p)
	if len(p.FeatureIDs) > 0 {
		p.FeatureID = p.FeatureIDs[0]
	}
	for _, f := range m.Features {
		if f.ID == p.Feature.ID || f.ID == p.FeatureID || f.ID == p.SketchID {
			return f.BodyID
		}
	}
	return m.ActiveBodyID
}

// createFeatureBody records the explicit NEW_BODY intent in the same command
// as the feature. One command creates one Body, regardless of its solid count.
func createFeatureBody(m *PartModel, f *Feature) []modelcore.ModelChange {
	created, b := appendOwnedBody(m, f.ID)
	active, _ := modelcore.NewChange(modelcore.ChangeUpdate, modelcore.PropertyAddress{EntityID: "part", SlotID: "active-body"}, m.ActiveBodyID, b.ID)
	m.ActiveBodyID = b.ID
	f.BodyID = b.ID
	f.Operation = "ADD"
	return []modelcore.ModelChange{created, active}
}

func appendOwnedBody(m *PartModel, featureID string) (modelcore.ModelChange, PartBody) {
	order := 1
	for _, b := range m.Bodies {
		order = max(order, b.Order+1)
	}
	b := PartBody{ID: "body-" + featureID, Name: nextBodyName(*m), Order: order, Visible: true, CreatedByFeatureID: featureID}
	m.Bodies = append(m.Bodies, b)
	created, _ := modelcore.NewChange(modelcore.ChangeCreate, modelcore.PropertyAddress{EntityID: b.ID, SlotID: "body.entity"}, nil, b)
	return created, b
}

// A feature-owned Body disappears with its originating feature. Do not silently
// discard later features: users must delete those dependents first.
func removeFeatureBody(m *PartModel, featureID string) ([]modelcore.ModelChange, error) {
	for i, b := range m.Bodies {
		if b.CreatedByFeatureID != featureID {
			continue
		}
		for _, f := range m.Features {
			if f.BodyID == b.ID {
				return nil, fmt.Errorf("%w: cannot delete feature %s while Body feature %s depends on it", ErrValidation, featureID, f.ID)
			}
		}
		deleted, _ := modelcore.NewChange(modelcore.ChangeDelete, modelcore.PropertyAddress{EntityID: b.ID, SlotID: "body.entity"}, bodyDefinition(b), nil)
		changes := []modelcore.ModelChange{deleted}
		m.Bodies = append(m.Bodies[:i], m.Bodies[i+1:]...)
		if m.ActiveBodyID == b.ID {
			next := ""
			if len(m.Bodies) > 0 {
				next = m.Bodies[0].ID
			}
			active, _ := modelcore.NewChange(modelcore.ChangeUpdate, modelcore.PropertyAddress{EntityID: "part", SlotID: "active-body"}, b.ID, next)
			changes = append(changes, active)
			m.ActiveBodyID = next
		}
		return changes, nil
	}
	return nil, nil
}

func featureUnavailable(f Feature) bool {
	return f.EvaluationStatus == "FAILED" || f.EvaluationStatus == "BLOCKED"
}

func partIssueNodes(model PartModel) map[modelcore.DependencyKey]string {
	issues := map[modelcore.DependencyKey]string{}
	datum := func(id, status string) {
		if status != "" {
			issues[modelcore.DependencyKey("datum:"+id)] = status
		}
	}
	for _, v := range model.DatumPoints {
		datum(v.ID, v.EvaluationStatus)
	}
	for _, v := range model.DatumPlanes {
		datum(v.ID, v.EvaluationStatus)
	}
	for _, v := range model.DatumAxes {
		datum(v.ID, v.EvaluationStatus)
	}
	for _, f := range model.Features {
		if featureUnavailable(f) {
			issues[modelcore.DependencyKey("feature:"+f.ID)] = f.EvaluationStatus
		}
	}
	return issues
}

func onlySuppressionFailures(model PartModel) bool {
	if !partHasFailedFeature(model) {
		return false
	}
	downstream := suppressionDescendants(model)
	if len(downstream) == 0 {
		return false
	}
	for key := range partIssueNodes(model) {
		if !downstream[key] {
			return false
		}
	}
	return true
}

// Independent commands can regenerate a Part with existing localized issues.
// A newly failed or blocked definition must still pass the command's own gate.
func inheritedSuppressionFailures(before, after PartModel) bool {
	if !onlySuppressionFailures(after) {
		return false
	}
	prior := partIssueNodes(before)
	for key, status := range partIssueNodes(after) {
		if prior[key] != status {
			return false
		}
	}
	return true
}

// Restore definition edges for this classification only. Suppression removes
// active evaluation edges, including stock and face-supported sketch inputs.
func suppressionDescendants(model PartModel) map[modelcore.DependencyKey]bool {
	var seeds []modelcore.DependencyKey
	for _, f := range model.Features {
		if f.Suppressed {
			seeds = append(seeds, modelcore.DependencyKey("feature:"+f.ID))
		}
	}
	if len(seeds) == 0 {
		return nil
	}
	model.Features = append([]Feature(nil), model.Features...)
	for i := range model.Features {
		model.Features[i].Suppressed = false
	}
	graph, err := buildPartGraph(model)
	if err != nil {
		return nil
	}
	result := map[modelcore.DependencyKey]bool{}
	for _, key := range graph.DirtyClosure(seeds) {
		result[key] = true
	}
	return result
}

// A stale visual is provenance-bearing display context, never a Body result.
// It survives re-open and repeated failures; successful evaluation clears it.
func retainFailedBodyDisplay(model *PartModel, before PartModel, sourceVersion string) {
	var downstream map[modelcore.DependencyKey]bool
	if partHasFailedFeature(*model) {
		downstream = suppressionDescendants(*model)
	}
	for i := range model.Bodies {
		body := &model.Bodies[i]
		if body.GeometryKey != "" {
			body.DisplayFallback = nil
			continue
		}
		failed := false
		for _, f := range model.Features {
			if f.BodyID == body.ID && (f.EvaluationStatus == "FAILED" || f.EvaluationStatus == "BLOCKED") {
				if downstream[modelcore.DependencyKey("feature:"+f.ID)] {
					continue
				}
				failed = true
				break
			}
		}
		if !failed {
			body.DisplayFallback = nil
			continue
		}
		index := bodyIndex(before, body.ID)
		if index < 0 {
			body.DisplayFallback = nil
			continue
		}
		previous := before.Bodies[index]
		if previous.GeometryKey != "" {
			body.DisplayFallback = &BodyDisplayFallback{GeometryKey: previous.GeometryKey, SourceVersionID: sourceVersion}
		} else if previous.DisplayFallback != nil {
			copy := *previous.DisplayFallback
			body.DisplayFallback = &copy
		}
	}
}
func fallbackVisualArtifact(a Artifact) Artifact {
	// A fallback can pass through several read-model projections after its
	// authoritative representations have already been removed.
	if naming, exists := a.Representations["NAMING"]; exists {
		a.VisualNamingDigest = naming.Digest
	}
	visual, exists := a.Representations["VISUAL"]
	a.Representations = map[string]Representation{}
	if exists {
		a.Representations["VISUAL"] = visual
	}
	return a
}
