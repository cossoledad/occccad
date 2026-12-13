package workspace

import (
	"fmt"
	"strings"

	"github.com/occccad/occccad/internal/modelcore"
)

func parameterPresentation(model PartModel, parameter modelcore.ParameterDefinition) modelcore.ParameterDefinition {
	if parameter.OwnerFeatureID == "" {
		return presentPartParameter(model, parameter, nil)
	}
	for i := range model.Features {
		if model.Features[i].ID == parameter.OwnerFeatureID {
			return presentPartParameter(model, parameter, &model.Features[i])
		}
	}
	return presentPartParameter(model, parameter, nil)
}

func presentPartParameter(model PartModel, parameter modelcore.ParameterDefinition, feature *Feature) modelcore.ParameterDefinition {
	parameter.DisplayAlias = parameter.Key
	if parameter.OwnerFeatureID == "" {
		parameter.DisplayName = parameter.Label
		if parameter.DisplayName == "" {
			parameter.DisplayName = parameter.Key
		}
		parameter.QualifiedDisplayPath = parameter.DisplayName
		parameter.DisplayAlias = parameter.Key
		return parameter
	}
	if feature == nil {
		parameter.DisplayName, parameter.QualifiedDisplayPath = parameter.Label, parameter.Label
		name, setID := "", ""
		for _, p := range model.DatumPlanes {
			if p.ID == parameter.OwnerFeatureID {
				name, setID = p.Name, p.GeometricalSetID
			}
		}
		for _, p := range model.DatumAxes {
			if p.ID == parameter.OwnerFeatureID {
				name, setID = p.Name, p.GeometricalSetID
			}
		}
		for _, p := range model.DatumPoints {
			if p.ID == parameter.OwnerFeatureID {
				name, setID = p.Name, p.GeometricalSetID
			}
		}
		for _, m := range model.Measurements {
			if m.ID == parameter.OwnerFeatureID {
				name = m.Name
			}
		}
		if name != "" {
			parts := []string{name, parameter.Label}
			sets := map[string]GeometricalSet{}
			for _, set := range model.GeometricalSets {
				sets[set.ID] = set
			}
			seen := map[string]bool{}
			for setID != "" && !seen[setID] {
				seen[setID] = true
				set, ok := sets[setID]
				if !ok {
					break
				}
				parts = append([]string{set.Name}, parts...)
				setID = set.ParentID
			}
			parameter.QualifiedDisplayPath = strings.Join(parts, "\\")
		}
		return parameter
	}
	featureName := feature.Name
	if featureName == "" {
		featureName = strings.Title(strings.ToLower(feature.Type))
	}
	bodyName := "几何体"
	for _, body := range model.Bodies {
		if body.ID == feature.BodyID {
			bodyName = body.Name
			break
		}
	}
	group, name := "", parameter.Label
	switch parameter.PropertySlot {
	case "recessDiameter":
		group, name = "孔", "沉孔直径"
	case "recessDepth":
		group, name = "孔", "沉孔深度"
	case "loft:startMagnitude":
		group, name = "放样起端", "影响系数"
	case "loft:endMagnitude":
		group, name = "放样末端", "影响系数"
	case "drillTipAngle":
		group, name = "孔", "钻尖夹角"
	case "thread:majorDiameter":
		group, name = "螺纹标注", "公称直径"
	case "thread:pitch":
		group, name = "螺纹标注", "螺距"
	case "thread:depth":
		group, name = "螺纹标注", "标注深度"
	case "countersinkAngle":
		group, name = "孔", "锥面夹角"
	case "diameter":
		group, name = "孔", "直径"
	case "depth":
		group, name = "孔", "深度"
	case "thin:thickness":
		group, name = "薄壁", "厚度"
	case "thin:thickness2":
		group, name = "薄壁", "第二侧厚度"
	case "splitOffset":
		group, name = "分割平面", "偏移"
	case "startOffset":
		group, name = "起始限制", "偏移"
	case "endOffset":
		group, name = "终止限制", "偏移"
	case "length":
		group, name = "第一限制", "长度"
	default:
		if parameter.Lifecycle == "SKETCH_DIMENSION" {
			group = "尺寸约束"
			switch strings.ToUpper(parameter.Label) {
			case "DISTANCE":
				name = "距离"
			case "LENGTH":
				name = "长度"
			case "RADIUS":
				name = "半径"
			case "ARC_LENGTH":
				name = "弧长"
			case "MIN_CLEARANCE":
				name = "最小间隙"
			case "MAX_SPAN":
				name = "最大跨距"
			case "DIAMETER":
				name = "直径"
			case "ANGLE":
				name = "角度"
			}
		}
	}
	if name == "" {
		name = "参数"
	}
	parameter.DisplayName = name
	parts := []string{bodyName, featureName}
	if group != "" {
		parts = append(parts, group)
	}
	parameter.QualifiedDisplayPath = strings.Join(append(parts, name), "\\")
	return parameter
}

func resolveQualifiedParameterSource(model PartModel, source string) (string, error) {
	wanted := strings.TrimSpace(source)
	var found string
	for _, parameter := range model.Parameters {
		if parameterPresentation(model, parameter).QualifiedDisplayPath != wanted {
			continue
		}
		if found != "" {
			return "", fmt.Errorf("%w: parameter display path is ambiguous", ErrValidation)
		}
		found = parameter.Key
	}
	if found != "" {
		return found, nil
	}
	return source, nil
}

func presentParameters(model *PartModel) {
	features := make(map[string]*Feature, len(model.Features))
	for i := range model.Features {
		feature := &model.Features[i]
		if features[feature.ID] == nil {
			features[feature.ID] = feature
		}
	}
	for i := range model.Parameters {
		parameter := model.Parameters[i]
		model.Parameters[i] = presentPartParameter(*model, parameter, features[parameter.OwnerFeatureID])
	}
}
