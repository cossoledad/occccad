#include <BRepCheck_Analyzer.hxx>
#include <Adaptor3d_CurveOnSurface.hxx>
#include <BRepAdaptor_Curve.hxx>
#include <BRepAdaptor_Curve2d.hxx>
#include <BRepAdaptor_Surface.hxx>
#include <BRepAlgoAPI_Check.hxx>
#include <BRepBuilderAPI_FindPlane.hxx>
#include <BRepBuilderAPI_MakeEdge.hxx>
#include <BRepBuilderAPI_MakeFace.hxx>
#include <BRepBuilderAPI_MakeWire.hxx>
#include <BRep_Builder.hxx>
#include <BRep_Tool.hxx>
#include <Geom2d_BSplineCurve.hxx>
#include <GeomConvert.hxx>
#include <GeomConvert_CompCurveToBSplineCurve.hxx>
#include <GeomFill_BSplineCurves.hxx>
#include <GeomFill_Generator.hxx>
#include <GeomLib_CheckCurveOnSurface.hxx>
#include <Geom_BSplineCurve.hxx>
#include <Geom_BSplineSurface.hxx>
#include <Geom_Plane.hxx>
#include <Geom_TrimmedCurve.hxx>
#include <TopExp.hxx>
#include <TopoDS.hxx>
#include <TopoDS_Compound.hxx>
#include <TopoDS_Vertex.hxx>

#include <internal/fill_boundary_face.hpp>

#include <algorithm>
#include <array>
#include <cmath>
#include <limits>

namespace occccad::kernel::detail {
namespace {
using Loop = std::vector<TopoDS_Edge>;
struct Side {
    TopoDS_Edge source;
    gp_Pnt2d from, to;  // In wire traversal order.
};
struct Rail {
    Handle(Geom_BSplineCurve) curve;
    std::vector<double> stops{0};
};

Handle(Geom_BSplineCurve) polynomial_span(const TopoDS_Edge& edge) {
    BRepAdaptor_Curve c(edge);
    const auto type = c.GetType();
    if (type != GeomAbs_Line && type != GeomAbs_BezierCurve && type != GeomAbs_BSplineCurve)
        return {};
    if (type != GeomAbs_Line && (c.Degree() > 12 || c.NbPoles() > 128))
        return {};
    double a, b;
    auto geom = BRep_Tool::Curve(edge, a, b);
    if (geom.IsNull())
        return {};
    auto span = GeomConvert::CurveToBSplineCurve(new Geom_TrimmedCurve(geom, a, b));
    return span->IsRational() ? Handle(Geom_BSplineCurve){} : span;
}

bool smooth_joint(const TopoDS_Edge& before, const TopoDS_Edge& after) {
    auto tangent = [](const TopoDS_Edge& edge, bool atEnd) {
        BRepAdaptor_Curve c(edge);
        const bool rev = edge.Orientation() == TopAbs_REVERSED;
        auto t = c.DN(atEnd != rev ? c.LastParameter() : c.FirstParameter(), 1);
        return rev ? -t : t;
    };
    const auto a = tangent(before, true), b = tangent(after, false);
    return a.Magnitude() > Precision::Confusion() && b.Magnitude() > Precision::Confusion() &&
           a.Angle(b) <= 1e-7;
}
Rail make_rail(const Loop& edges, double tolerance) {
    GeomConvert_CompCurveToBSplineCurve join;
    Rail rail;
    for (const auto& e : edges) {
        auto span = polynomial_span(e);
        if (span.IsNull())
            return {};
        if (e.Orientation() == TopAbs_REVERSED)
            span->Reverse();
        // Chord lengths keep short segments local in the common longitudinal parameter.
        const double length = span->StartPoint().Distance(span->EndPoint());
        if (length <= Precision::Confusion())
            return {};
        auto knots = span->Knots();
        for (int i = 1; i <= knots.Length(); ++i)
            knots(i) = (knots(i) - span->FirstParameter()) /
                       (span->LastParameter() - span->FirstParameter()) * length;
        span->SetKnots(knots);
        // Match parameter speeds at a smooth subdivision. Remove redundant
        // knots while retaining the original segment stops for individual trims.
        const size_t pos = rail.stops.size() - 1;
        const bool smooth = pos > 0 && smooth_joint(edges[pos - 1], e);
        if (!join.Add(span, tolerance, true, smooth, smooth ? 0 : Geom_BSplineCurve::MaxDegree()))
            return {};
        rail.curve = join.BSplineCurve();
        if (rail.curve->NbPoles() > 128)
            return {};
        rail.stops.push_back(rail.curve->LastParameter());
    }
    const double length = rail.stops.back();
    for (auto& t : rail.stops)
        t /= length;
    auto knots = rail.curve->Knots();
    for (int i = 1; i <= knots.Length(); ++i)
        knots(i) /= length;
    rail.curve->SetKnots(knots);
    return rail;
}

// All longitudinal derivative controls must cross every ruling control with the
// same sign in projection. Then even an integral of tangents between two stations
// cannot be parallel to the ruling joining two points at the second station.
bool regular_control_net(const Handle(Geom_BSplineSurface) & s,
                         const std::function<void()>& check) {
    if (s.IsNull() || s->IsURational() || s->IsVRational() || s->NbVPoles() != 2 ||
        s->NbUPoles() > 256)
        return false;
    const int n = s->NbUPoles();
    gp_Vec normal =
        gp_Vec(s->Pole(1, 1), s->Pole(n, 1)).Crossed(gp_Vec(s->Pole(1, 1), s->Pole(1, 2)));
    if (normal.Magnitude() <= Precision::SquareConfusion())
        return false;
    normal.Normalize();
    for (int i = 1; i < n; ++i) {
        check();
        for (int side : {1, 2}) {
            const gp_Vec tangent(s->Pole(i, side), s->Pole(i + 1, side));
            for (int j = 1; j <= n; ++j) {
                const gp_Vec width(s->Pole(j, 1), s->Pole(j, 2));
                if (tangent.Crossed(width).Dot(normal) <=
                    Precision::Angular() * tangent.Magnitude() * width.Magnitude())
                    return false;
            }
        }
    }
    return true;
}

// Knot insertion leaves the surface unchanged and tightens the convex hulls
// of its derivative controls. Bound both refinement work and certificate size.
bool regular_strip(const Handle(Geom_BSplineSurface) & surface,
                   const std::function<void()>& check) {
    if (regular_control_net(surface, check))
        return true;
    if (surface.IsNull() || surface->IsURational() || surface->IsVRational() ||
        surface->NbVPoles() != 2)
        return false;
    auto refined = Handle(Geom_BSplineSurface)::DownCast(surface->Copy());
    for (int pass = 0; pass < 5; ++pass) {
        const auto knots = refined->UKnots();
        if (refined->NbUPoles() + knots.Length() - 1 > 256)
            break;
        for (int i = 1; i < knots.Length(); ++i) {
            check();
            refined->InsertUKnot((knots(i) + knots(i + 1)) / 2, 1, Precision::PConfusion());
        }
        if (regular_control_net(refined, check))
            return true;
    }
    return false;
}

// Imported and generated straight edges can be encoded as polynomial splines.
// The linear interpolant has coefficients at the Greville parameters in this basis.
double straight_span(const TopoDS_Edge& edge) {
    BRepAdaptor_Curve c(edge);
    const auto a = c.FirstParameter(), b = c.LastParameter();
    const auto start = c.Value(a), end = c.Value(b);
    if (c.GetType() != GeomAbs_Line) {
        auto spline = polynomial_span(edge);
        if (spline.IsNull())
            return 0;
        const auto& knots = spline->KnotSequence();
        for (int i = 1; i <= spline->NbPoles(); ++i) {
            double u = 0;
            for (int j = 1; j <= spline->Degree(); ++j)
                u += knots(i + j);
            const double t = (u / spline->Degree() - a) / (b - a);
            if (spline->Pole(i).Distance(start.Translated(gp_Vec(start, end) * t)) >
                Precision::Confusion())
                return 0;
        }
    }
    return start.Distance(end);
}

Handle(Geom_Surface) strip_support(const Loop& loop, double tolerance, std::vector<Side>& sides,
                                   const std::function<void()>& check) {
    const size_t n = loop.size();
    if (n < 4 || n > 32)
        return {};
    // Prefer short transverse ends. Ambiguous equal pairs have no preferred ruling.
    double best = std::numeric_limits<double>::infinity();
    size_t first = 0, last = 0;
    std::vector<double> lengths(n);
    for (size_t i = 0; i < n; ++i)
        lengths[i] = straight_span(loop[i]);
    double runner_up = best;
    for (size_t i = 0; i < n; ++i)
        for (size_t j = i + 2; j < n; ++j) {
            if ((j + 1) % n == i || !lengths[i] || !lengths[j])
                continue;
            const double score = lengths[i] + lengths[j];
            if (score < best) {
                runner_up = best;
                best = score;
                first = i;
                last = j;
            } else
                runner_up = std::min(runner_up, score);
        }
    if (!std::isfinite(best) || runner_up - best <= Precision::Confusion())
        return {};
    Loop bottom, top;
    for (size_t i = first + 1; i < last; ++i)
        bottom.push_back(loop[i]);
    for (size_t i = (first + n - 1) % n; i != last; i = (i + n - 1) % n)
        top.push_back(TopoDS::Edge(loop[i].Reversed()));
    auto a = make_rail(bottom, tolerance), b = make_rail(top, tolerance);
    if (a.curve.IsNull() || b.curve.IsNull())
        return {};
    GeomFill_Generator generator;
    generator.AddCurve(a.curve);
    generator.AddCurve(b.curve);
    generator.Perform(1e-12);
    const auto surface = Handle(Geom_BSplineSurface)::DownCast(generator.Surface());
    if (!regular_strip(surface, check))
        return {};
    for (size_t i = 0; i < bottom.size(); ++i)
        sides.push_back({bottom[i], {a.stops[i], 0}, {a.stops[i + 1], 0}});
    sides.push_back({loop[last], {1, 0}, {1, 1}});
    for (size_t i = top.size(); i > 0; --i)
        sides.push_back(
            {TopoDS::Edge(top[i - 1].Reversed()), {b.stops[i], 1}, {b.stops[i - 1], 1}});
    sides.push_back({loop[first], {0, 1}, {0, 0}});
    return surface;
}

// A fixed projection with strictly positive derivative minors is injective on
// a rectangle (Gale-Nikaido). The polynomial derivative lies in the convex
// hull of its forward control differences. Subdivide only inconclusive cells.
bool regular_cell(const Handle(Geom_BSplineSurface) & patch, const gp_Vec& u_axis,
                  const gp_Vec& v_axis, unsigned depth, unsigned& remaining,
                  const std::function<void()>& check) {
    check();
    if (remaining == 0)
        return false;
    --remaining;
    // With positive diagonal components, det(D) > 0 iff
    // (du.y / du.x) * (dv.x / dv.y) < 1. Bound all pairs in linear time.
    auto slopes = [](const gp_Vec& d, const gp_Vec& axis, const gp_Vec& other, double& low,
                     double& high) {
        const double length = d.Magnitude(), diagonal = d.Dot(axis);
        if (diagonal <= Precision::Angular() * length)
            return false;
        const double slope = d.Dot(other) / diagonal;
        low = std::min(low, slope);
        high = std::max(high, slope);
        return true;
    };
    double ulo = 0, uhi = 0, vlo = 0, vhi = 0;
    bool certified = true;
    const int nu = patch->NbUPoles(), nv = patch->NbVPoles();
    for (int i = 1; i <= nu && certified; ++i)
        for (int j = 1; j <= nv && certified; ++j) {
            const auto p = patch->Pole(i, j);
            if (i < nu)
                certified = slopes(gp_Vec(p, patch->Pole(i + 1, j)), u_axis, v_axis, ulo, uhi);
            if (j < nv && certified)
                certified = slopes(gp_Vec(p, patch->Pole(i, j + 1)), v_axis, u_axis, vlo, vhi);
        }
    certified = certified && std::max(ulo * vlo, uhi * vhi) < 1 - Precision::Angular();
    if (certified || depth == 14)
        return certified;
    double u0, u1, v0, v1;
    patch->Bounds(u0, u1, v0, v1);
    for (int half = 0; half < 2; ++half) {
        auto child = Handle(Geom_BSplineSurface)::DownCast(patch->Copy());
        const double u = (u0 + u1) / 2, v = (v0 + v1) / 2;
        if (depth % 2 == 0)
            child->Segment(half ? u : u0, half ? u1 : u, v0, v1);
        else
            child->Segment(u0, u1, half ? v : v0, half ? v1 : v);
        if (!regular_cell(child, u_axis, v_axis, depth + 1, remaining, check))
            return false;
    }
    return true;
}

Handle(Geom_Surface) four_sided_support(const Loop& loop, std::vector<Side>& sides,
                                        const std::function<void()>& check) {
    if (loop.size() < 4 || loop.size() > 32)
        return {};
    std::vector<size_t> corners;
    for (size_t i = 0; i < loop.size(); ++i)
        if (!smooth_joint(loop[(i + loop.size() - 1) % loop.size()], loop[i]))
            corners.push_back(i);
    if (corners.size() != 4)
        return {};
    std::array<Handle(Geom_BSplineCurve), 4> curves;
    const std::array<gp_Pnt2d, 4> uv{{{0, 0}, {1, 0}, {1, 1}, {0, 1}}};
    for (size_t i = 0; i < 4; ++i) {
        const auto next = (i + 1) % 4;
        Loop chain;
        for (size_t j = corners[i]; j != corners[next]; j = (j + 1) % loop.size())
            chain.push_back(loop[j]);
        auto rail = make_rail(chain, Precision::Confusion());
        if (rail.curve.IsNull() || rail.curve->NbPoles() > 32 || rail.curve->Degree() > 6)
            return {};
        curves[i] = rail.curve;
        const gp_Vec2d side(uv[i], uv[next]);
        for (size_t k = 0; k < chain.size(); ++k)
            sides.push_back({chain[k], uv[i].Translated(side * rail.stops[k]),
                             uv[i].Translated(side * rail.stops[k + 1])});
    }
    GeomFill_BSplineCurves construct(curves[0], curves[1], curves[2], curves[3],
                                     GeomFill_StretchStyle);
    const auto patch = construct.Surface();
    gp_Vec u(curves[0]->StartPoint(), curves[0]->EndPoint());
    gp_Vec v(curves[1]->StartPoint(), curves[1]->EndPoint());
    u += gp_Vec(curves[2]->EndPoint(), curves[2]->StartPoint());
    v += gp_Vec(curves[3]->EndPoint(), curves[3]->StartPoint());
    if (u.Crossed(v).Magnitude() <= Precision::SquareConfusion())
        return {};
    const gp_Vec normal = u.Crossed(v).Normalized();
    // Keep boundary poles and the planar projection fixed. Physical
    // neighbour spacing accounts for nonuniform parametrization and aspect ratio.
    for (int pass = 0; pass < 48; ++pass) {
        double movement = 0;
        check();
        for (int i = 2; i < patch->NbUPoles(); ++i)
            for (int j = 2; j < patch->NbVPoles(); ++j) {
                const auto center = patch->Pole(i, j);
                double h = 0, w = 0;
                for (auto [di, dj] : {std::pair{-1, 0}, {1, 0}, {0, -1}, {0, 1}}) {
                    const gp_Vec d(center, patch->Pole(i + di, j + dj));
                    const double weight = 1 / std::max(normal.Crossed(d).SquareMagnitude(),
                                                       Precision::SquareConfusion());
                    h += weight * d.Dot(normal);
                    w += weight;
                }
                const auto delta = h / w;
                patch->SetPole(i, j, center.Translated(normal * delta));
                movement = std::max(movement, std::abs(delta));
            }
        if (movement < Precision::Confusion())
            break;
    }

    const gp_Vec x = u.Normalized(), y = normal.Crossed(x);
    // Select a projection frame from tangents. Sampling only proposes a
    // frame; the interval test below certifies the entire rectangle.
    std::vector<gp_Vec> tangent_u, tangent_v;
    for (int i = 0; i <= 8; ++i)
        for (int j = 0; j <= 8; ++j) {
            gp_Pnt p;
            gp_Vec a, b;
            patch->D1(i / 8., j / 8., p, a, b);
            if (a.Magnitude() <= Precision::Confusion() || b.Magnitude() <= Precision::Confusion())
                return {};
            tangent_u.push_back(a.Normalized());
            tangent_v.push_back(b.Normalized());
        }
    gp_Vec best_u, best_v;
    double best = 0;
    for (int i = 0; i < 64; ++i) {
        const double angle = i * 2 * M_PI / 64;
        const gp_Vec axis = x * std::cos(angle) + y * std::sin(angle), other = normal.Crossed(axis);
        double margin = 1;
        for (size_t j = 0; j < tangent_u.size(); ++j)
            margin = std::min({margin, axis.Dot(tangent_u[j]), other.Dot(tangent_v[j])});
        if (margin > best) {
            best = margin;
            best_u = axis;
            best_v = other;
        }
    }
    unsigned remaining = 256;
    if (best <= 0 || !regular_cell(patch, best_u, best_v, 0, remaining, check))
        return {};
    return patch;
}

Handle(Geom2d_Curve) parameter_line(gp_Pnt2d from, gp_Pnt2d to, double a, double b) {
    TColgp_Array1OfPnt2d poles(1, 2);
    poles(1) = from;
    poles(2) = to;
    TColStd_Array1OfReal knots(1, 2);
    knots(1) = a;
    knots(2) = b;
    TColStd_Array1OfInteger mults(1, 2);
    mults.Init(2);
    return new Geom2d_BSplineCurve(poles, knots, mults, 1);
}
}  // namespace

std::optional<FillEdgeDeviation> measure_curve_on_face(const TopoDS_Edge& source,
                                                       const TopoDS_Edge& result,
                                                       const TopoDS_Face& face) {
    if (!BRep_Tool::SameParameter(result) || !BRep_Tool::SameRange(result))
        return {};
    Handle(BRepAdaptor_Surface) surface = new BRepAdaptor_Surface(face, false);
    std::optional<FillEdgeDeviation> worst;
    const auto check = [&](const TopoDS_Edge& edge, const TopoDS_Edge& oriented) {
        Handle(BRepAdaptor_Curve) curve = new BRepAdaptor_Curve(edge);
        Handle(BRepAdaptor_Curve2d) pc = new BRepAdaptor_Curve2d(oriented, face);
        if (std::abs(curve->FirstParameter() - pc->FirstParameter()) > Precision::PConfusion() ||
            std::abs(curve->LastParameter() - pc->LastParameter()) > Precision::PConfusion())
            return false;
        GeomLib_CheckCurveOnSurface deviation(curve);
        deviation.Perform(new Adaptor3d_CurveOnSurface(pc, surface));
        if (!deviation.IsDone() || !std::isfinite(deviation.MaxDistance()) ||
            !std::isfinite(deviation.MaxParameter()))
            return false;
        if (!worst || deviation.MaxDistance() > worst->distance)
            worst =
                FillEdgeDeviation{deviation.MaxDistance(), curve->Value(deviation.MaxParameter())};
        return true;
    };
    double a, b, c, d;
    TopLoc_Location l, m;
    const bool shared = BRep_Tool::Curve(source, l, a, b) == BRep_Tool::Curve(result, m, c, d) &&
                        l.IsEqual(m) && a == c && b == d;
    auto orientation = result;
    for (int side = 0; side < (BRep_Tool::IsClosed(result, face) ? 2 : 1); ++side) {
        if (!check(source, orientation) || (!shared && !check(result, orientation)))
            return {};
        orientation.Reverse();
    }
    return worst;
}

bool build_fill_boundary_face(const Loop& loop, double tolerance, FillSupport support,
                              const std::function<void()>& check, FillBoundaryFace& out) {
    try {
        BRep_Builder builder;
        Handle(Geom_Surface) surface;
        std::vector<Side> sides;
        if (support == FillSupport::plane) {
            TopoDS_Compound all;
            builder.MakeCompound(all);
            for (const auto& edge : loop)
                builder.Add(all, edge);
            BRepBuilderAPI_FindPlane fit(all, Precision::Confusion());
            if (!fit.Found())
                return false;
            surface = fit.Plane();
            for (const auto& edge : loop)
                sides.push_back({edge, {}, {}});
        } else {
            surface = support == FillSupport::ruled ? strip_support(loop, tolerance, sides, check)
                                                    : four_sided_support(loop, sides, check);
            if (surface.IsNull())
                return false;
        }
        std::vector<FillTrim> trims;
        for (const auto& side : sides) {
            Handle(Geom2d_Curve) uv;
            if (support != FillSupport::plane) {
                double a, b;
                BRep_Tool::Range(side.source, a, b);
                uv = side.source.Orientation() == TopAbs_REVERSED
                         ? parameter_line(side.to, side.from, a, b)
                         : parameter_line(side.from, side.to, a, b);
            }
            trims.push_back({side.source, uv});
        }
        return trim_fill_support(surface, trims, tolerance, check, out);
    } catch (const Standard_Failure&) {
        return false;
    }
}

bool trim_fill_support(const Handle(Geom_Surface)& surface, const std::vector<FillTrim>& sides,
                       double tolerance, const std::function<void()>& check, FillBoundaryFace& out) {
    try {
        BRep_Builder builder;
        BRepBuilderAPI_MakeWire wire;
        Loop built;
        for (const auto& side : sides) {
            check();
            double a, b;
            auto curve = BRep_Tool::Curve(side.source, a, b);
            if (curve.IsNull())
                return false;
            BRepBuilderAPI_MakeEdge make(curve, a, b);
            if (!make.IsDone())
                return false;
            auto edge = make.Edge();
            const bool reverse = side.source.Orientation() == TopAbs_REVERSED;
            if (!side.pcurve.IsNull())
                builder.UpdateEdge(edge, side.pcurve, surface, TopLoc_Location(), Precision::Confusion());
            if (reverse)
                edge.Reverse();
            wire.Add(edge);
            if (!wire.IsDone())
                return false;
            built.push_back(TopoDS::Edge(wire.Edge().Oriented(side.source.Orientation())));
        }
        BRepBuilderAPI_MakeFace face(surface, wire.Wire(), true);
        if (!face.IsDone())
            return false;
        TopTools_IndexedMapOfShape reachable;
        TopExp::MapShapes(face.Face(), TopAbs_EDGE, reachable);
        if (static_cast<size_t>(reachable.Extent()) != sides.size())
            return false;
        for (size_t i = 0; i < sides.size(); ++i) {
            check();
            const auto& edge = built[i];
            if (!reachable.Contains(edge))
                return false;
            const auto deviation = measure_curve_on_face(sides[i].source, edge, face.Face());
            if (!deviation || deviation->distance > tolerance)
                return false;
            // These are newly built edges and vertices; report the measured
            // representation error to subsequent sewing and offset algorithms.
            if (deviation->distance > BRep_Tool::Tolerance(edge)) {
                builder.UpdateEdge(edge, deviation->distance);
                builder.UpdateVertex(TopExp::FirstVertex(edge), deviation->distance);
                builder.UpdateVertex(TopExp::LastVertex(edge), deviation->distance);
            }
        }
        if (!BRepCheck_Analyzer(face.Face()).IsValid() ||
            !BRepAlgoAPI_Check(face.Face(), false, true).IsValid())
            return false;
        FillBoundaryFace verified;
        for (size_t i = 0; i < sides.size(); ++i) {
            const auto& src = sides[i].source;
            verified.history.AddGenerated(src, built[i]);
            verified.history.AddGenerated(TopExp::FirstVertex(src, true),
                                          TopExp::FirstVertex(built[i], true));
            verified.history.AddGenerated(TopExp::LastVertex(src, true),
                                          TopExp::LastVertex(built[i], true));
        }
        verified.face = face.Face();
        out = std::move(verified);
        return true;
    } catch (const Standard_Failure&) {
        return false;
    }
}
}  // namespace occccad::kernel::detail
