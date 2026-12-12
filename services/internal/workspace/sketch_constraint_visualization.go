package workspace

import (
	"fmt"
	"math"
)

type constraintVisual2D struct {
	Kind          string
	Positions     []SketchPoint2
	Label         string
	LabelPosition *SketchPoint2
}

func add2(a, b SketchPoint2) SketchPoint2 { return SketchPoint2{a.X + b.X, a.Y + b.Y} }
func sub2(a, b SketchPoint2) SketchPoint2 { return SketchPoint2{a.X - b.X, a.Y - b.Y} }
func scale2(a SketchPoint2, value float64) SketchPoint2 {
	return SketchPoint2{a.X * value, a.Y * value}
}
func midpoint2(a, b SketchPoint2) SketchPoint2 { return scale2(add2(a, b), 0.5) }
func normalize2(a SketchPoint2) SketchPoint2 {
	length := math.Hypot(a.X, a.Y)
	if length < 1e-9 {
		return SketchPoint2{X: 1}
	}
	return scale2(a, 1/length)
}

func constraintEntityAnchor(entity SketchEntity) (SketchPoint2, bool) {
	switch entity.Kind {
	case "POINT":
		if entity.Point != nil {
			return *entity.Point, true
		}
	case "LINE":
		if entity.Start != nil && entity.End != nil {
			return midpoint2(*entity.Start, *entity.End), true
		}
	case "CIRCLE", "ARC", "SPLINE", "ELLIPSE", "ELLIPTICAL_ARC":
		points := sampleProfileCurve(profileCurve(entity, false))
		if len(points) > 0 {
			return points[(len(points)-1)/2], true
		}
	}
	return SketchPoint2{}, false
}

func constraintReferencePoint(reference SketchGeometryRef, entities map[string]SketchEntity) (SketchPoint2, bool) {
	if reference.Target == "SKETCH_ORIGIN" {
		return SketchPoint2{}, true
	}
	entity, exists := entities[reference.EntityID]
	if !exists {
		return SketchPoint2{}, false
	}
	switch reference.SubElement {
	case "POINT":
		if entity.Point != nil {
			return *entity.Point, true
		}
	case "START", "END":
		first, last, ok := entityProfileEndpoints(entity)
		if ok && reference.SubElement == "START" {
			return first, true
		}
		if ok {
			return last, true
		}
	case "CENTER":
		if entity.Center != nil {
			return *entity.Center, true
		}
	case "CONTROL":
		points := entity.ControlPoints
		if entity.Mode == "CONTROL" {
			points = entity.Poles
		}
		if reference.ControlPointIndex != nil && *reference.ControlPointIndex >= 0 && *reference.ControlPointIndex < len(points) {
			return points[*reference.ControlPointIndex], true
		}
	case "WHOLE", "DIRECTION":
		return constraintEntityAnchor(entity)
	}
	return SketchPoint2{}, false
}

func constraintLine(reference SketchGeometryRef, entities map[string]SketchEntity) (SketchPoint2, SketchPoint2, bool) {
	if reference.Target == "SKETCH_X_AXIS" {
		return SketchPoint2{X: -110}, SketchPoint2{X: 110}, true
	}
	if reference.Target == "SKETCH_Y_AXIS" {
		return SketchPoint2{Y: -110}, SketchPoint2{Y: 110}, true
	}
	entity, exists := entities[reference.EntityID]
	if !exists || entity.Kind != "LINE" || entity.Start == nil || entity.End == nil || (reference.SubElement != "WHOLE" && reference.SubElement != "DIRECTION") {
		return SketchPoint2{}, SketchPoint2{}, false
	}
	return *entity.Start, *entity.End, true
}

func appendArrow(positions []SketchPoint2, tip, direction SketchPoint2) []SketchPoint2 {
	unit := normalize2(direction)
	normal := SketchPoint2{-unit.Y, unit.X}
	base := add2(tip, scale2(unit, 3))
	return append(positions, tip, add2(base, scale2(normal, 1.35)), tip, add2(base, scale2(normal, -1.35)))
}

func constraintValueLabel(constraint SketchConstraint) string {
	value := "不可测"
	if constraint.Value != nil {
		value = fmt.Sprintf("%g", math.Round(*constraint.Value*1000)/1000)
	}
	if constraint.Reference {
		value = "(" + value + ")"
	}
	switch constraint.Kind {
	case "HORIZONTAL_DISTANCE":
		return "ΔX " + value
	case "VERTICAL_DISTANCE":
		return "ΔY " + value
	case "RADIUS":
		return "R " + value
	case "ARC_LENGTH":
		return "⌒ " + value
	case "MIN_CLEARANCE":
		return "min " + value
	case "MAX_SPAN":
		return "max " + value
	case "DIAMETER":
		return "Ø " + value
	case "ANGLE":
		return value + "°"
	default:
		return value
	}
}

func linearConstraintVisual(a, b SketchPoint2, label string, placement *SketchPoint2) constraintVisual2D {
	direction := normalize2(sub2(b, a))
	normal := SketchPoint2{-direction.Y, direction.X}
	offset := math.Max(8, math.Min(18, math.Hypot(b.X-a.X, b.Y-a.Y)*0.25))
	if placement != nil {
		delta := sub2(*placement, midpoint2(a, b))
		offset = delta.X*normal.X + delta.Y*normal.Y
		if math.Abs(offset) < 4 {
			if offset < 0 {
				offset = -4
			} else {
				offset = 4
			}
		}
	}
	qa, qb := add2(a, scale2(normal, offset)), add2(b, scale2(normal, offset))
	positions := []SketchPoint2{a, qa, b, qb, qa, qb}
	positions = appendArrow(positions, qa, direction)
	positions = appendArrow(positions, qb, scale2(direction, -1))
	labelPosition := add2(midpoint2(qa, qb), scale2(normal, 2.5))
	if offset < 0 {
		labelPosition = add2(midpoint2(qa, qb), scale2(normal, -2.5))
	}
	if placement != nil {
		labelPosition = *placement
	}
	return constraintVisual2D{Kind: "LINE_SEGMENTS", Positions: positions, Label: label, LabelPosition: &labelPosition}
}

func constraintLineIntersection(a1, a2, b1, b2 SketchPoint2) SketchPoint2 {
	a, b := sub2(a2, a1), sub2(b2, b1)
	denominator := a.X*b.Y - a.Y*b.X
	if math.Abs(denominator) < 1e-9 {
		return midpoint2(midpoint2(a1, a2), midpoint2(b1, b2))
	}
	delta := sub2(b1, a1)
	return add2(a1, scale2(a, (delta.X*b.Y-delta.Y*b.X)/denominator))
}

func constraintVisual(constraint SketchConstraint, entities map[string]SketchEntity) (constraintVisual2D, bool) {
	points := make([]SketchPoint2, 0, len(constraint.References))
	for _, reference := range constraint.References {
		if point, exists := constraintReferencePoint(reference, entities); exists {
			points = append(points, point)
		}
	}
	switch constraint.Kind {
	case "HORIZONTAL_DISTANCE", "VERTICAL_DISTANCE":
		if len(points) == 2 {
			projected := SketchPoint2{X: points[1].X, Y: points[0].Y}
			if constraint.Kind == "VERTICAL_DISTANCE" {
				projected = SketchPoint2{X: points[0].X, Y: points[1].Y}
			}
			visual := linearConstraintVisual(points[0], projected, constraintValueLabel(constraint), constraint.LabelPosition)
			visual.Positions[2] = points[1]
			return visual, true
		}
	case "DISTANCE", "MIN_CLEARANCE", "MAX_SPAN":
		if len(constraint.References) == 2 {
			firstLineA, firstLineB, firstIsLine := constraintLine(constraint.References[0], entities)
			secondLineA, secondLineB, secondIsLine := constraintLine(constraint.References[1], entities)
			firstPoint, firstIsPoint := constraintReferencePoint(constraint.References[0], entities)
			secondPoint, secondIsPoint := constraintReferencePoint(constraint.References[1], entities)
			if !firstIsLine && !secondIsLine && firstIsPoint && secondIsPoint {
				return linearConstraintVisual(firstPoint, secondPoint, constraintValueLabel(constraint), constraint.LabelPosition), true
			}
			if firstIsLine && secondIsLine {
				point := midpoint2(firstLineA, firstLineB)
				direction := sub2(secondLineB, secondLineA)
				square := direction.X*direction.X + direction.Y*direction.Y
				if square > 0 {
					delta := sub2(point, secondLineA)
					projection := add2(secondLineA, scale2(direction, (delta.X*direction.X+delta.Y*direction.Y)/square))
					return linearConstraintVisual(point, projection, constraintValueLabel(constraint), constraint.LabelPosition), true
				}
			}
			point, lineA, lineB, ok := firstPoint, secondLineA, secondLineB, firstIsPoint && secondIsLine
			if firstIsLine && secondIsPoint {
				point, lineA, lineB, ok = secondPoint, firstLineA, firstLineB, true
			}
			if ok {
				direction := sub2(lineB, lineA)
				lengthSquared := direction.X*direction.X + direction.Y*direction.Y
				if lengthSquared > 1e-18 {
					projection := add2(lineA, scale2(direction, (sub2(point, lineA).X*direction.X+sub2(point, lineA).Y*direction.Y)/lengthSquared))
					return linearConstraintVisual(point, projection, constraintValueLabel(constraint), constraint.LabelPosition), true
				}
			}
		}
	case "LENGTH":
		if len(constraint.References) > 0 {
			if first, second, exists := constraintLine(constraint.References[0], entities); exists {
				return linearConstraintVisual(first, second, constraintValueLabel(constraint), constraint.LabelPosition), true
			}
		}
	case "RADIUS", "DIAMETER", "ARC_LENGTH":
		if len(constraint.References) == 0 {
			break
		}
		entity, exists := entities[constraint.References[0].EntityID]
		if !exists || entity.Center == nil || (entity.Kind != "CIRCLE" && entity.Kind != "ARC") {
			break
		}
		angle := math.Pi / 4
		if entity.Kind == "ARC" {
			angle = (entity.StartAngle + entity.EndAngle) / 2
		}
		direction := SketchPoint2{math.Cos(angle), math.Sin(angle)}
		if constraint.LabelPosition != nil {
			direction = normalize2(sub2(*constraint.LabelPosition, *entity.Center))
		}
		first := add2(*entity.Center, scale2(direction, entity.Radius))
		second := *entity.Center
		if constraint.Kind == "DIAMETER" {
			second = add2(*entity.Center, scale2(direction, -entity.Radius))
		}
		positions := appendArrow([]SketchPoint2{second, first}, first, sub2(second, first))
		if constraint.Kind == "DIAMETER" {
			positions = appendArrow(positions, second, sub2(first, second))
		}
		labelPosition := add2(midpoint2(first, second), scale2(SketchPoint2{-direction.Y, direction.X}, 3))
		if constraint.LabelPosition != nil {
			positions = append(positions, first, *constraint.LabelPosition)
			labelPosition = *constraint.LabelPosition
		}
		return constraintVisual2D{Kind: "LINE_SEGMENTS", Positions: positions,
			Label: constraintValueLabel(constraint), LabelPosition: &labelPosition}, true
	case "MAJOR_RADIUS", "MINOR_RADIUS":
		if len(constraint.References) != 1 {
			break
		}
		e, ok := entities[constraint.References[0].EntityID]
		if !ok || e.Center == nil || (e.Kind != "ELLIPSE" && e.Kind != "ELLIPTICAL_ARC") {
			break
		}
		t := 0.0
		if constraint.Kind == "MINOR_RADIUS" {
			t = math.Pi / 2
		}
		return linearConstraintVisual(*e.Center, ellipsePoint(e, t), constraintValueLabel(constraint), constraint.LabelPosition), true
	case "ANGLE":
		if len(constraint.References) < 2 {
			break
		}
		a1, a2, aok := constraintLine(constraint.References[0], entities)
		b1, b2, bok := constraintLine(constraint.References[1], entities)
		if !aok || !bok {
			break
		}
		origin := constraintLineIntersection(a1, a2, b1, b2)
		a, b := normalize2(sub2(a2, a1)), normalize2(sub2(b2, b1))
		firstAngle := math.Atan2(a.Y, a.X)
		sweep := math.Atan2(a.X*b.Y-a.Y*b.X, a.X*b.X+a.Y*b.Y)
		if sector := constraint.AngleSector; sector != nil {
			if sector.FirstReversed {
				firstAngle += math.Pi
			}
			sweep = sketchMeasuredAngle(a, b, sector) * math.Pi / 180
			if sector.Clockwise {
				sweep = -sweep
			}
		}
		secondAngle := firstAngle + sweep

		arc := make([]SketchPoint2, 65)
		radius := 14.0
		if constraint.LabelPosition != nil {
			radius = math.Max(6, math.Hypot(constraint.LabelPosition.X-origin.X, constraint.LabelPosition.Y-origin.Y)-4)
		}
		for index := range arc {
			angle := firstAngle + (secondAngle-firstAngle)*float64(index)/12
			arc[index] = add2(origin, SketchPoint2{radius * math.Cos(angle), radius * math.Sin(angle)})
		}
		positions := []SketchPoint2{origin, arc[0], origin, arc[len(arc)-1]}
		for index := 1; index < len(arc); index++ {
			positions = append(positions, arc[index-1], arc[index])
		}
		middleAngle := (firstAngle + secondAngle) / 2
		labelPosition := add2(origin, SketchPoint2{(radius + 4) * math.Cos(middleAngle), (radius + 4) * math.Sin(middleAngle)})
		if constraint.LabelPosition != nil {
			labelPosition = *constraint.LabelPosition
		}
		return constraintVisual2D{Kind: "LINE_SEGMENTS", Positions: positions,
			Label: constraintValueLabel(constraint), LabelPosition: &labelPosition}, true
	default:
		anchors := []SketchPoint2{}
		if constraint.Kind == "FIXED_POINT" && constraint.FixedPoint != nil {
			anchors = append(anchors, *constraint.FixedPoint)
		} else if constraint.Kind == "CONCENTRIC" && len(constraint.References) > 0 {
			if entity, exists := entities[constraint.References[0].EntityID]; exists && entity.Center != nil {
				anchors = append(anchors, *entity.Center)
			}
		} else if (constraint.Kind == "PARALLEL" || constraint.Kind == "COLLINEAR" || constraint.Kind == "EQUAL") && len(points) > 0 {
			for _, point := range points {
				anchors = append(anchors, add2(point, SketchPoint2{4, 4}))
			}
		} else if (constraint.Kind == "TANGENT" || constraint.Kind == "PERPENDICULAR") && len(points) >= 2 {
			anchors = append(anchors, add2(midpoint2(points[0], points[1]), SketchPoint2{4, 4}))
		} else if len(points) > 0 {
			point := points[0]
			if constraint.Kind != "COINCIDENT" {
				point = add2(point, SketchPoint2{4, 4})
			}
			anchors = append(anchors, point)
		}
		if len(anchors) > 0 {
			return constraintVisual2D{Kind: "POINTS", Positions: anchors}, true
		}
	}
	return constraintVisual2D{}, false
}
