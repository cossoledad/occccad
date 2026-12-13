package workspace

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"slices"

	"github.com/occccad/occccad/internal/geometry"
	"github.com/occccad/occccad/internal/modelcore"
)

// Independent slots own a Body. A combined projection owns only a stage in the
// selected Body. Both identities depend exclusively on immutable domain IDs.
func patternResultStageID(owner, target string, slot int) string {
	if slot > 0 {
		return patternMemberID(owner, slot, "body")
	}
	return patternMemberID(owner, 0, target)
}

func reconcilePatternCommand(raw json.RawMessage, set modelcore.ChangeSet) (json.RawMessage, modelcore.ChangeSet, error) {
	if !bytes.Contains(raw, []byte(`"materialScope"`)) && !bytes.Contains(raw, []byte(`"scopeOwnerId"`)) && !bytes.Contains(raw, []byte(`"INDEPENDENT"`)) && !bytes.Contains(raw, []byte(`"targetBodyIds"`)) && !bytes.Contains(raw, []byte(`"patternParentId"`)) {
		return raw, set, nil
	}
	var m PartModel
	if err := json.Unmarshal(raw, &m); err != nil {
		return nil, set, err
	}
	groups := map[string][]Feature{}
	previous := map[string]Feature{}
	for _, f := range m.Features {
		previous[f.ID] = f
		if f.ScopeOwnerID != "" {
			groups[f.ScopeOwnerID] = append(groups[f.ScopeOwnerID], f)
		}
		if f.PatternParentID != "" {
			groups[f.PatternParentID] = append(groups[f.PatternParentID], f)
		}
	}
	var ordered []Feature
	for _, p := range m.Features {
		if p.ScopeOwnerID != "" || p.PatternParentID != "" {
			continue
		}
		prefix := m
		prefix.Features = ordered
		ordered = append(ordered, p)
		if p.MaterialScope != nil || len(groups[p.ID]) > 0 && groups[p.ID][0].ScopeOwnerID != "" {
			children, err := scopeChildren(prefix, p, groups[p.ID], previous)
			if err != nil {
				return nil, set, err
			}
			ordered = append(ordered, children...)
			continue
		}
		if p.Type != "SOLID_PATTERN" || p.Pattern == nil {
			continue
		}
		active := map[string]bool{}
		children := groups[p.ID]
		add := func(target string, slot int) error {
			id := patternResultStageID(p.ID, target, slot)
			active[id] = !p.Suppressed
			if existing, ok := previous[id]; ok {
				if existing.Type != "PATTERN_RESULT" || existing.PatternParentID != p.ID {
					return fmt.Errorf("%w: PATTERN_RESULT_ID_CONFLICT", ErrValidation)
				}
				return nil
			}
			if slot > 0 {
				if bodyIndex(m, "body-"+id) >= 0 {
					return fmt.Errorf("%w: PATTERN_RESULT_BODY_CONFLICT", ErrValidation)
				}
				change, body := appendOwnedBody(&m, id)
				target = body.ID
				set.Changes = append(set.Changes, change)
			}
			children = append(children, Feature{ID: id, Name: "阵列结果", Type: "PATTERN_RESULT", BodyID: target, PatternParentID: p.ID, PatternMemberSlot: slot})
			return nil
		}
		slots, err := formalPatternSlots(p.Pattern, previous)
		if err != nil && !p.Suppressed {
			return nil, set, err
		}
		if !p.Suppressed && len(slots) > 1 {
			if p.Pattern.ResultMode == "INDEPENDENT" {
				for _, slot := range slots {
					if slot != 0 {
						if err := add("", slot); err != nil {
							return nil, set, err
						}
					}
				}
			} else {
				for _, id := range p.Pattern.TargetBodyIDs {
					if id != p.BodyID {
						if err := add(id, 0); err != nil {
							return nil, set, err
						}
					}
				}
			}
		}
		for _, f := range children {
			f.Suppressed = !active[f.ID]
			ordered = append(ordered, f)
		}
	}
	orderChanged := !slices.EqualFunc(ordered, m.Features, func(a, b Feature) bool { return a.ID == b.ID })
	changed := false
	for i := range ordered {
		f := &ordered[i]
		before, exists := previous[f.ID]
		if orderChanged {
			f.Order = i + 1
		}
		if exists && before.Order == f.Order && before.Suppressed == f.Suppressed {
			continue
		}
		kind := modelcore.ChangeCreate
		var prior any
		if exists {
			kind = modelcore.ChangeUpdate
			prior = featureHistoryDefinition(before)
		}
		change, err := modelcore.NewChange(kind, modelcore.PropertyAddress{EntityID: f.ID, SlotID: "entity"}, prior, featureHistoryDefinition(*f))
		if err != nil {
			return nil, set, err
		}
		set.Changes = append(set.Changes, change)
		set.ImpactSeeds = append(set.ImpactSeeds, modelcore.DependencyKey("feature:"+f.ID))
		changed = true
	}
	if !changed {
		return raw, set, nil
	}
	m.Features = ordered
	if err := validatePartStructure(m); err != nil {
		return nil, set, err
	}
	result, err := json.Marshal(m)
	return result, set, err
}

type patternProjectionKey struct{}
type patternProjection struct {
	parent, target string
	slot           int
}

// Evaluate one explicit output using the same owner prefix, seed tools and
// recipe. The projection is compiled into the worker inputs and cache key.
func (s *Service) patternResultInput(ctx context.Context, reqID string, model PartModel, f Feature) (geometry.ProfilePad, error) {
	spec := geometry.ProfilePad{FeatureID: f.ID, BodyID: f.BodyID, Generator: "PATTERN_RESULT", BodyOperation: "ADD"}
	for _, p := range model.Features {
		if p.ID != f.PatternParentID {
			continue
		}
		projection := patternProjection{parent: p.ID, slot: f.PatternMemberSlot}
		if projection.slot == 0 {
			projection.target = f.BodyID
			spec.BodyOperation = p.Operation
		}
		ctx = context.WithValue(ctx, patternProjectionKey{}, projection)
		ctx = context.WithValue(ctx, skipPartCheckpointKey{}, true)
		tools, err := s.booleanToolInputs(ctx, reqID, model, Feature{Tools: []FeatureStageRef{{BodyID: p.BodyID, FeatureID: p.ID}}})
		spec.Tools = tools
		return spec, err
	}
	return spec, fmt.Errorf("%w: PATTERN_RESULT_PARENT_INVALID", ErrValidation)
}

func (s *Service) compilePatternOutput(ctx context.Context, reqID string, model PartModel, f Feature, spec *geometry.ProfilePad, placements []PatternPlacement) ([]PatternPlacement, error) {
	projection, _ := ctx.Value(patternProjectionKey{}).(patternProjection)
	if projection.parent != f.ID {
		spec.PatternResultMode = "COMBINE"
		if f.Pattern.ResultMode == "INDEPENDENT" || len(f.Pattern.TargetBodyIDs) > 0 && !slices.Contains(f.Pattern.TargetBodyIDs, f.BodyID) {
			return slices.DeleteFunc(placements, func(p PatternPlacement) bool { return p.Slot != 0 }), nil
		}
		return placements, nil
	}
	spec.PatternResultMode = "MEMBER_TOOLS"
	if projection.slot != 0 {
		return slices.DeleteFunc(placements, func(p PatternPlacement) bool { return p.Slot != 0 && p.Slot != projection.slot }), nil
	}
	var stage string
	for _, up := range model.Features {
		if up.ID == f.ID {
			break
		}
		if up.BodyID == projection.target && !up.Suppressed && isBodyFeature(up.Type) {
			stage = up.ID
		}
	}
	if stage == "" {
		return nil, fmt.Errorf("%w: PATTERN_TARGET_STAGE_UNAVAILABLE", ErrValidation)
	}
	tools, err := s.booleanToolInputs(ctx, reqID, model, Feature{Tools: []FeatureStageRef{{BodyID: projection.target, FeatureID: stage}}})
	spec.Tools = tools
	return placements, err
}
