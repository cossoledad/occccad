package workspace

import (
	"fmt"
	"math"
)

// Express the second side by rotating the profile frame about the same world
// axis. The kernel still builds one exact revolution, including for a full turn.
func revolveFrame(f Feature, start, end [2]float64, origin, u, n [3]float64) ([3]float64, [3]float64, [3]float64, float64, error) {
	total, back := f.Angle, 0.0
	switch f.Extent {
	case "SYMMETRIC":
		back = total / 2
	case "TWO_SIDED":
		back = f.Angle2
		total += back
	}
	if f.Reversed {
		back = -back
	}
	v := cross3(n, u)
	var axis, anchor [3]float64
	for i := range axis {
		axis[i] = (end[0]-start[0])*u[i] + (end[1]-start[1])*v[i]
		anchor[i] = start[0]*u[i] + start[1]*v[i]
	}
	axis, ok := normalize3(axis)
	if !ok {
		return origin, u, n, 0, fmt.Errorf("%w: REVOLVE_AXIS_INVALID", ErrValidation)
	}
	s, c := math.Sincos(-back * math.Pi / 180)
	rotate := func(a [3]float64) [3]float64 {
		b, d := cross3(axis, a), dot3(axis, a)
		for i := range a {
			a[i] = c*a[i] + s*b[i] + (1-c)*d*axis[i]
		}
		return a
	}
	rotated := rotate(anchor)
	for i := range origin {
		origin[i] += anchor[i] - rotated[i]
	}
	return origin, rotate(u), rotate(n), total * math.Pi / 180, nil
}
