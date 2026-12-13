package workspace

import (
	"context"
	"fmt"
	"slices"
	"strings"

	"github.com/occccad/occccad/internal/modelcore"
)

// A result belongs to one definition and one stock. Reordering the list of
// stocks never changes the feature ID used by downstream topology selections.
func scopeResultID(owner, body string) string {
	return patternMemberID(owner, 0, "material-scope/"+body)
}
func scopeCandidate(f Feature, id string) bool {
	for _, tool := range f.Tools {
		if tool.BodyID == id {
			return false
		}
	}
	return f.MaterialScope != nil && (f.MaterialScope.Mode == "INTERSECTING" || slices.Contains(f.MaterialScope.BodyIDs, id))
}
func scopeChildren(prefix PartModel, f Feature, children []Feature, previous map[string]Feature) ([]Feature, error) {
	active := map[string]bool{}
	if s := f.MaterialScope; s != nil {
		if !(isSolidGenerator(f.Type) || f.Type == "LOFT" || f.Type == "HOLE" || f.Type == "BOOLEAN") || f.Operation != "REMOVE" && f.Operation != "ADD" || f.BooleanResult != nil && f.BooleanResult.Mode == "EXPLICIT" || f.ThinWall != nil && f.ThinWall.Rib {
			return nil, fmt.Errorf("%w: 当前加工方式不支持多实体范围", ErrValidation)
		}
		if s.Mode != "SELECTED" && s.Mode != "INTERSECTING" || s.Mode == "INTERSECTING" && len(s.BodyIDs) > 0 || s.Mode == "SELECTED" && !slices.Contains(s.BodyIDs, f.BodyID) {
			return nil, fmt.Errorf("%w: 指定范围须包含特征所属实体", ErrValidation)
		}
		stock := map[string]bool{}
		for _, stage := range prefix.Features {
			if !stage.Suppressed && !stage.ScopeSkipped && isBodyFeature(stage.Type) {
				stock[stage.BodyID] = true
			}
		}
		for _, b := range prefix.Bodies {
			if !scopeCandidate(f, b.ID) || !stock[b.ID] || bodyConsumed(prefix, b.ID) {
				continue
			}
			active[b.ID] = true
			if b.ID == f.BodyID {
				continue
			}
			id := scopeResultID(f.ID, b.ID)
			if old, ok := previous[id]; ok {
				if old.ScopeOwnerID != f.ID || old.BodyID != b.ID || old.Type != "SCOPE_RESULT" {
					return nil, fmt.Errorf("%w: SCOPE_RESULT_CONFLICT", ErrValidation)
				}
			} else {
				children = append(children, Feature{ID: id, Type: "SCOPE_RESULT", ScopeOwnerID: f.ID, Name: f.Name + " · 加工结果", BodyID: b.ID})
			}
		}
		if !f.Suppressed && (!active[f.BodyID] || len(active) > 64 || s.Mode == "SELECTED" && len(active) != len(s.BodyIDs)) {
			return nil, fmt.Errorf("%w: 加工范围包含重复、缺失、已消耗或尚无材料的实体，最多支持 64 个目标", ErrValidation)
		}
	}
	for i := range children {
		children[i].Suppressed = f.Suppressed || !active[children[i].BodyID]
	}
	return children, nil
}

// Share the evaluated parameters and input definitions, never copy them into
// a second editable feature. Preserve each target's own naming stage.
func projectScopeResults(m PartModel, body string) PartModel {
	var out []Feature
	for i, f := range m.Features {
		if f.BodyID != body || f.Suppressed || f.ScopeOwnerID == "" && !f.ScopeSkipped {
			continue
		}
		if out == nil {
			out = slices.Clone(m.Features)
		}
		if f.ScopeSkipped {
			out[i].Suppressed = true
			continue
		}
		for _, p := range m.Features[:i] {
			if p.ID != f.ScopeOwnerID {
				continue
			}
			p.BodyID, p.ID, p.Order, p.MaterialScope, p.ScopeSkipped = body, f.ID, f.Order, nil, false
			out[i] = p
			break
		}
	}
	if out != nil {
		m.Features = out
	}
	return m
}

func (s *Service) resolveMaterialScope(ctx context.Context, request string, m *PartModel, index int) error {
	root := m.Features[index]
	found := false
	for i := index; i < len(m.Features); i++ {
		stage := &m.Features[i]
		if i > index && stage.ScopeOwnerID != root.ID {
			break
		}
		stage.ScopeSkipped = false
		if stage.Suppressed {
			continue
		}
		if root.MaterialScope.Mode == "INTERSECTING" {
			// A subtraction probe uses the same complete tool and exact positive
			// material witness as the final cut. Mere contact is never a match.
			prefix := *m
			prefix.Features = slices.Clone(m.Features[:i+1])
			prefix.Features[index].Operation = "REMOVE"
			_, err := s.evaluateBodyPrefix(ctx, request+"/scope/"+stage.ID, prefix, stage.BodyID)
			if err != nil {
				if ctx.Err() != nil {
					return ctx.Err()
				}
				text := err.Error()
				matches := featureFailurePattern.FindAllStringSubmatch(text, -1)
				if len(matches) == 0 || matches[len(matches)-1][1] != stage.ID {
					return err
				}
				switch {
				case strings.Contains(text, "NO_MATERIAL_CHANGE: cut does not intersect"), strings.Contains(text, "THROUGH_ALL_TARGET_BEHIND"), strings.Contains(text, "HOLE_NO_MATERIAL_INTERSECTION"), strings.Contains(text, "HOLE_POSITION_NO_MATERIAL_INTERSECTION"):
					stage.ScopeSkipped = true
					continue
				case root.Operation == "ADD" && strings.Contains(text, "EMPTY_RESULT:"):
				default:
					return err
				}
			}
		}
		found = true
	}
	if !found {
		return fmt.Errorf("%w: FEATURE_FAILED[%s]: 没有与工具体相交的上游材料", ErrValidation, root.ID)
	}
	return nil
}

func scopeMembers(m PartModel, owner string) []string {
	var ids []string
	for _, f := range m.Features {
		if (f.ID == owner && f.MaterialScope != nil || f.ScopeOwnerID == owner) && !f.Suppressed && !f.ScopeSkipped {
			ids = append(ids, f.BodyID)
		}
	}
	return ids
}
func scopePreview(before, m PartModel, definition Feature, primary string, others []string, changes []SolidMemberChange) ([]string, []SolidMemberChange) {
	for _, f := range m.Features {
		if f.MaterialScope == nil && f.ID != definition.ID {
			continue
		}
		prior, now := scopeMembers(before, f.ID), scopeMembers(m, f.ID)
		change := SolidMemberChange{FeatureID: f.ID, Name: f.Name, Role: "加工实体"}
		for _, id := range now {
			if !slices.Contains(prior, id) {
				change.Added = append(change.Added, id)
			}
		}
		for _, id := range prior {
			if !slices.Contains(now, id) {
				change.Removed = append(change.Removed, id)
			}
		}
		changed := len(change.Added)+len(change.Removed) > 0
		if changed {
			changes = append(changes, change)
		}
		if changed || f.ID == definition.ID || slices.Contains(now, primary) || slices.Contains(others, f.BodyID) {
			for _, id := range append(now, prior...) {
				if id != primary && bodyIndex(m, id) >= 0 && !slices.Contains(others, id) {
					others = append(others, id)
				}
			}
		}
	}
	return others, changes
}

func scopedFailure(m PartModel, c modelcore.DomainCommand) bool {
	owner := previewFeature(c.Payload, m)
	if owner.MaterialScope == nil {
		return false
	}
	members := scopeMembers(m, owner.ID)
	for _, f := range m.Features {
		if (f.EvaluationStatus == "FAILED" || f.EvaluationStatus == "BLOCKED") && slices.Contains(members, f.BodyID) {
			return true
		}
	}
	return false
}
