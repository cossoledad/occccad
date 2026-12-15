#include "internal/drawing_projection.hpp"

#include <BRepAdaptor_Curve.hxx>
#include <BRepAdaptor_Surface.hxx>
#include <BRep_Tool.hxx>
#include <HLRAlgo_EdgeIterator.hxx>
#include <HLRBRep_Algo.hxx>
#include <HLRBRep_Data.hxx>
#include <HLRBRep_FaceIterator.hxx>
#include <HLRTopoBRep_OutLiner.hxx>
#include <Precision.hxx>
#include <TopExp.hxx>
#include <TopExp_Explorer.hxx>
#include <TopTools_IndexedDataMapOfShapeListOfShape.hxx>
#include <TopoDS.hxx>
#include <gp_Circ2d.hxx>
#include <gp_Cylinder.hxx>
#include <gp_Elips2d.hxx>
#include <gp_Pln.hxx>

#include <cmath>
#include <optional>
#include <stdexcept>

namespace occccad::kernel::detail {
namespace {
gp_Ax2 frame(const std::string& view) {
    // Match the Part ISO orientation with an orthographic projector.
    if (view == "ISO")
        return {gp::Origin(), gp_Dir(1, -1, 1), gp_Dir(1, 1, 0)};
    if (view == "FRONT")
        return {gp::Origin(), gp::DZ(), gp::DX()};
    if (view == "BACK")
        return {gp::Origin(), -gp::DZ(), -gp::DX()};
    if (view == "TOP")
        return {gp::Origin(), gp::DY(), gp::DX()};
    if (view == "BOTTOM")
        return {gp::Origin(), -gp::DY(), gp::DX()};
    if (view == "RIGHT")
        return {gp::Origin(), gp::DX(), -gp::DZ()};
    if (view == "LEFT")
        return {gp::Origin(), -gp::DX(), gp::DZ()};
    throw std::invalid_argument("Unknown drawing direction");
}
Vec2 point(const gp_Pnt2d& p) {
    return {p.X(), p.Y()};
}
// A straight generator on a cylinder has a constant radial normal along the
// entire edge. Check the oriented normals on both sides, never a 2D coincidence.
bool smooth_generator(const TopoDS_Edge& edge, const TopTools_ListOfShape& faces,
                      const gp_Dir& sight) {
    if (faces.Extent() != 2 || faces.First().IsSame(faces.Last()) || BRep_Tool::Degenerated(edge))
        return false;
    BRepAdaptor_Curve curve(edge);
    if (curve.GetType() != GeomAbs_Line)
        return false;
    constexpr double angular = 1.e-7;
    std::optional<gp_Dir> first;
    std::optional<gp_Pln> plane;
    std::optional<gp_Cylinder> wall;
    bool aligned = true;
    for (const auto& shape : faces) {
        const auto& face = TopoDS::Face(shape);
        if (face.Orientation() != TopAbs_FORWARD && face.Orientation() != TopAbs_REVERSED)
            return false;
        BRepAdaptor_Surface s(face);
        gp_Dir n;
        bool direct;
        if (s.GetType() == GeomAbs_Plane) {
            plane = s.Plane();
            n = plane->Position().Direction();
            direct = plane->Position().Direct();
        } else if (s.GetType() == GeomAbs_Cylinder) {
            wall = s.Cylinder();
            const auto cylinder = wall->Position();
            if (!curve.Line().Direction().IsParallel(cylinder.Direction(), angular))
                return false;
            const gp_Vec r(cylinder.Location(), curve.Value(curve.FirstParameter()));
            const gp_Vec axis(cylinder.Direction());
            const auto radial = r - axis * r.Dot(axis);
            if (radial.SquareMagnitude() < 1.e-20)
                return false;
            n = gp_Dir(radial);
            direct = cylinder.Direct();
        } else {
            return false;
        }
        if (direct != (face.Orientation() == TopAbs_FORWARD))
            n.Reverse();
        if (std::abs(n.Dot(sight)) < angular || (first && !first->IsEqual(n, 1.e-5)))
            return false;  // grazing outline or actual crease
        if (first)
            aligned = first->IsEqual(n, angular);
        first = n;
    }
    // At double contact, a small radial residual can cause a much larger
    // angular residual at the trimmed endpoint. Verify analytic tangency
    // of the complete supporting plane and cylinder in model units.
    if (plane && wall)
        return std::abs(plane->Axis().Direction().Dot(wall->Axis().Direction())) <= 1.e-10 &&
               std::abs(plane->Distance(wall->Location()) - wall->Radius()) <=
                   Precision::Confusion();
    return aligned;
}

// HLR can leave a visible interval at a tangential contact of projected rims.
// On a solid, a ray entering both incident faces immediately enters material.
// Check the whole circular interval, leaving mixed and grazing cases to HLR.
bool back_facing_rim(const TopTools_ListOfShape& faces, const gp_Dir& sight, const gp_Circ& rim,
                     double a, double b) {
    if (faces.Extent() != 2)
        return false;
    bool plane = false, wall = false;
    constexpr double angular = 1e-10;
    for (const auto& shape : faces) {
        const auto& face = TopoDS::Face(shape);
        if (face.Orientation() != TopAbs_FORWARD && face.Orientation() != TopAbs_REVERSED)
            return false;
        const double sign = face.Orientation() == TopAbs_FORWARD ? 1. : -1.;
        const BRepAdaptor_Surface surface(face);
        if (surface.GetType() == GeomAbs_Plane) {
            const auto axes = surface.Plane().Position();
            plane = (axes.Direct() ? sign : -sign) * axes.Direction().Dot(sight) < -angular;
        } else if (surface.GetType() == GeomAbs_Cylinder &&
                   surface.Cylinder().Axis().Direction().IsParallel(rim.Axis().Direction(),
                                                                    angular)) {
            // Extrusion can produce an indirect UV frame even on a forward face.
            const double outward = surface.Cylinder().Position().Direct() ? sign : -sign;
            const double x = outward * sight.Dot(rim.Position().XDirection());
            const double y = outward * sight.Dot(rim.Position().YDirection());
            if (std::hypot(x, y) <= angular)
                return false;
            const double pi = std::acos(-1.);
            const double offset = std::remainder((a + b) * .5 - std::atan2(-y, -x), 2 * pi);
            wall = std::abs(offset) + (b - a) * .5 <= pi * .5 + angular;
        }
    }
    return plane && wall;
}
constexpr size_t max_points = 120000;
void append(DrawingCurve& curve, const gp_Pnt2d& p, size_t& count) {
    if (++count > max_points)
        throw std::length_error("Projection point budget exceeded");
    curve.points.push_back(point(p));
}
// Use the 2D projected curve, including silhouette edges. Lines and circles
// stay analytic. Ellipses keep their axes and trimmed interval for snaps.
DrawingEllipse projected_ellipse(const HLRBRep_Curve& curve, double a, double b) {
    const auto ellipse = curve.Ellipse();
    const auto dir = ellipse.XAxis().Direction();
    const auto center = point(ellipse.Location());
    const double u = ellipse.MajorRadius(), v = ellipse.MinorRadius();
    DrawingEllipse out{center, {u * dir.X(), u * dir.Y()}, {-v * dir.Y(), v * dir.X()}};
    // HLR parameters can run backwards on a projected edge. Recover the
    // positive interval in the canonical right-handed 2D frame.
    auto param = [&](double t) {
        const auto p = curve.Value(t);
        const double x = p.X() - center.x, y = p.Y() - center.y;
        return std::atan2((y * dir.X() - x * dir.Y()) / v, (x * dir.X() + y * dir.Y()) / u);
    };
    const double tau = 2 * std::acos(-1.);
    auto ccw = [&](double t) { return std::fmod(t + tau, tau); };
    out.start = param(a);
    out.end = param(b);
    const double mid = param((a + b) / 2);
    // At the seam, both endpoints of a full rim can round to either
    // side of the same angle. The opposite midpoint disambiguates a tiny arc.
    if (std::abs(std::remainder(out.end - out.start, tau)) < 1e-10 &&
        std::abs(std::remainder(mid - out.start, tau)) > tau / 4) {
        out.end = out.start + tau;
        return out;
    }
    if (ccw(mid - out.start) > ccw(out.end - out.start))
        std::swap(out.start, out.end);
    if (out.end <= out.start)
        out.end += tau;
    return out;
}
void sample(const HLRBRep_Curve& c, DrawingCurve& out, double a, double b, size_t& count,
            int depth = 0) {
    const auto pa = c.Value(a), pb = c.Value(b), pm = c.Value((a + b) / 2);
    const gp_Pnt2d chord((pa.X() + pb.X()) / 2, (pa.Y() + pb.Y()) / 2);
    if (depth < 3 || pm.Distance(chord) > 0.01) {
        if (depth >= 18)
            throw std::length_error("Projection curve subdivision limit");
        sample(c, out, a, (a + b) / 2, count, depth + 1);
        sample(c, out, (a + b) / 2, b, count, depth + 1);
    } else
        append(out, pb, count);
}
bool interval(const gp_Ax2& view, const HLRBRep_Curve& c, DrawingCurve& out, double a, double b,
              size_t& count) {
    if (!std::isfinite(a) || !std::isfinite(b) || b <= a)
        return false;
    const auto p = c.Value(a), q = c.Value(b);
    const auto& original = c.GetCurve();
    if (original.GetType() == GeomAbs_Circle &&
        std::abs(original.Circle().Axis().Direction().Dot(view.Direction())) < 1e-12) {
        // An edge-on arc can double back, even with coincident endpoints.
        // Include both extrema of the projected sinusoid inside this HLR interval.
        const auto axes = original.Circle().Position();
        const auto along = axes.Direction().Crossed(view.Direction());
        const double phase = std::atan2(along.Dot(axes.YDirection()), along.Dot(axes.XDirection()));
        const double pi = std::acos(-1.);
        gp_Pnt2d lo = p, hi = p;
        auto coordinate = [&](const gp_Pnt2d& t) {
            return t.X() * along.Dot(view.XDirection()) + t.Y() * along.Dot(view.YDirection());
        };
        auto extend = [&](const gp_Pnt2d& t) {
            if (coordinate(t) < coordinate(lo))
                lo = t;
            if (coordinate(t) > coordinate(hi))
                hi = t;
        };
        extend(q);
        const double first = phase + pi * std::ceil((a - phase) / pi);
        for (int i = 0; i < 2 && first + i * pi < b; ++i)
            extend(c.Value(first + i * pi));
        if (lo.Distance(hi) < 1e-7)
            return false;
        out.kind = "LINE";
        append(out, lo, count);
        append(out, hi, count);
    } else if (c.GetType() == GeomAbs_Line) {
        if (p.Distance(q) < 1e-7)
            return false;
        out.kind = "LINE";
        append(out, p, count);
        append(out, q, count);
    } else if (c.GetType() == GeomAbs_Circle) {
        const auto circle = c.Circle();
        out.center = point(circle.Location());
        out.radius = circle.Radius();
        if (out.radius < 1e-7)
            return false;
        if (p.Distance(q) < 1e-7 && b - a > 3.14) {
            out.kind = "CIRCLE";
            return true;
        }
        if (p.Distance(q) < 1e-7)
            return false;
        out.kind = "ARC";
        auto angle = [&](const gp_Pnt2d& t) {
            return std::atan2(t.Y() - out.center.y, t.X() - out.center.x);
        };
        out.start = angle(p);
        out.end = angle(q);
        const auto mid = angle(c.Value((a + b) / 2));
        const double tau = 2 * std::acos(-1.);
        auto ccw = [&](double x) { return std::fmod(x + tau, tau); };
        if (ccw(mid - out.start) > ccw(out.end - out.start))
            std::swap(out.start, out.end);
        if (out.end <= out.start)
            out.end += tau;
    } else {
        out.kind = "POLYLINE";
        if (c.GetType() == GeomAbs_Ellipse && c.Ellipse().MinorRadius() > 1e-7)
            out.ellipse = projected_ellipse(c, a, b);
        append(out, p, count);
        sample(c, out, a, b, count);
    }
    return true;
}
}  // namespace
std::vector<DrawingCurve> orthographic_projection(
    const std::vector<std::pair<std::string, TopoDS_Shape>>& bodies, const std::string& direction,
    const std::function<bool()>& cancelled) {
    const auto check = [&]() {
        if (cancelled && cancelled())
            throw std::runtime_error("Projection cancelled");
    };
    check();
    Handle(HLRBRep_Algo) algo = new HLRBRep_Algo;
    std::vector<TopTools_IndexedMapOfShape> edges(bodies.size());
    std::vector<TopTools_IndexedMapOfShape> originals(bodies.size());
    TopTools_IndexedDataMapOfShapeListOfShape solid_faces;
    const auto view = frame(direction);
    size_t total = 0;
    for (size_t i = 0; i < bodies.size(); ++i) {
        TopExp::MapShapes(bodies[i].second, TopAbs_EDGE, edges[i]);
        TopExp::MapShapes(bodies[i].second, TopAbs_FACE, originals[i]);
        total += edges[i].Extent();
        if (total > 8000)
            throw std::length_error("Orthographic projection edge budget exceeded");
        for (TopExp_Explorer solids(bodies[i].second, TopAbs_SOLID); solids.More(); solids.Next())
            TopExp::MapShapesAndAncestors(solids.Current(), TopAbs_EDGE, TopAbs_FACE, solid_faces);
        algo->Add(bodies[i].second);
    }
    if (total == 0)
        throw std::invalid_argument("No drawable edges");
    algo->Projector(HLRAlgo_Projector(view));
    algo->Update();
    check();
    algo->Hide();
    check();
    auto ds = algo->DataStructure();
    // A seam closes the surface parameter domain. Keep it only if this
    // projection actually uses it as a silhouette or another face boundary.
    std::vector<bool> seam(ds->EdgeMap().Extent() + 1), boundary(seam.size());
    std::vector<DrawingCurve> silhouettes(seam.size());
    std::vector<bool> outline(seam.size());
    std::vector<bool> ambiguous(seam.size());
    HLRBRep_FaceIterator faces;
    for (int i = 1; i <= ds->NbFaces(); ++i) {
        check();
        const auto& face = TopoDS::Face(ds->FaceMap()(i));
        BRepAdaptor_Surface surface(face);
        DrawingCurve owner;
        if (surface.GetType() == GeomAbs_Cylinder) {
            for (size_t b = 0; b < bodies.size(); ++b) {
                auto& history = algo->ShapeBounds(static_cast<int>(b + 1)).Shape()->DataStructure();
                auto original = history.NewSOldS(face);
                const auto index = originals[b].FindIndex(
                    original.IsNull() ? static_cast<const TopoDS_Shape&>(face) : original);
                if (!index)
                    continue;
                if (owner.cylinder_face) {
                    owner = {};
                    break;
                }
                owner.cylinder_face = index;
                owner.body_id = bodies[b].first;
            }
        }
        for (faces.InitEdge(ds->FDataArray().ChangeValue(i)); faces.MoreEdge(); faces.NextEdge()) {
            const int j = faces.Edge();
            if (faces.OutLine() || faces.Internal())
                outline[j] = true;
            if (owner.cylinder_face && (faces.OutLine() || faces.Internal())) {
                const auto cylinder = surface.Cylinder();
                const auto axis = cylinder.Axis().Direction();
                const auto& curve = ds->EDataArray().ChangeValue(j).Geometry().GetCurve();
                if (!axis.IsParallel(view.Direction(), 1e-10)) {
                    auto right = axis.Crossed(view.Direction());
                    // Give the same side to reversed surface parameterizations.
                    const double x = right.Dot(view.XDirection());
                    if (x < -1e-10 || (std::abs(x) <= 1e-10 && right.Dot(view.YDirection()) < 0))
                        right.Reverse();
                    const gp_Vec radial(cylinder.Location(), curve.Value(curve.FirstParameter()));
                    const auto side = radial.Dot(gp_Vec(right)) < 0 ? "LEFT" : "RIGHT";
                    auto& prev = silhouettes[j];
                    if (prev.cylinder_face &&
                        (prev.cylinder_face != owner.cylinder_face ||
                         prev.body_id != owner.body_id || prev.silhouette_side != side))
                        ambiguous[j] = true;
                    prev = owner;
                    prev.silhouette_side = side;
                }
            }
            if (faces.OutLine() || faces.Internal() ||
                !BRep_Tool::IsClosed(TopoDS::Edge(ds->EdgeMap()(j)), face))
                boundary[j] = true;
            else
                seam[j] = true;
        }
    }
    std::vector<DrawingCurve> curves;
    size_t count = 0;
    for (int j = 1; j <= ds->EdgeMap().Extent(); ++j) {
        check();
        auto& data = ds->EDataArray().ChangeValue(j);
        if (data.Vertical() || (seam[j] && !boundary[j]))
            continue;
        const auto& projected = ds->EdgeMap()(j);
        DrawingCurve source;
        TopoDS_Shape original_edge;
        for (size_t i = 0; i < bodies.size(); ++i) {
            auto index = edges[i].FindIndex(projected);
            if (!index) {
                auto& history = algo->ShapeBounds(static_cast<int>(i + 1)).Shape()->DataStructure();
                const auto original = history.NewSOldS(projected);
                if (!original.IsNull())
                    index = edges[i].FindIndex(original);
            }
            if (index) {
                if (source.local_edge) {
                    source = {};
                    break;
                }
                original_edge = edges[i](index);
                source.local_edge = index;
                source.body_id = bodies[i].first;
            }
        }
        if (silhouettes[j].cylinder_face)
            source = ambiguous[j] ? DrawingCurve{} : silhouettes[j];
        if (!outline[j] && source.local_edge && solid_faces.Contains(original_edge))
            source.tangent =
                smooth_generator(TopoDS::Edge(original_edge),
                                 solid_faces.FindFromKey(original_edge), view.Direction());
        auto emit = [&](bool hidden, double a, double b) {
            if (curves.size() >= 30000)
                throw std::length_error("Projection interval budget exceeded");
            auto out = source;
            out.hidden = hidden;
            if (!interval(view, data.Geometry(), out, a, b, count))
                return;
            const auto& curve = data.Geometry().GetCurve();
            if (!hidden && out.ellipse && source.local_edge && curve.GetType() == GeomAbs_Circle) {
                if (solid_faces.Contains(original_edge))
                    out.hidden = back_facing_rim(solid_faces.FindFromKey(original_edge),
                                                 view.Direction(), curve.Circle(), a, b);
            }
            curves.push_back(std::move(out));
        };
        HLRAlgo_EdgeIterator it;
        double a, b;
        float ta, tb;
        for (it.InitVisible(data.Status()); it.MoreVisible(); it.NextVisible()) {
            it.Visible(a, ta, b, tb);
            emit(false, a, b);
        }
        for (it.InitHidden(data.Status()); it.MoreHidden(); it.NextHidden()) {
            it.Hidden(a, ta, b, tb);
            emit(true, a, b);
        }
    }
    return curves;
}
}  // namespace occccad::kernel::detail
