#include <Adaptor3d_CurveOnSurface.hxx>
#include <BRepAdaptor_Curve.hxx>
#include <BRepAlgoAPI_Common.hxx>
#include <BRepBuilderAPI_MakeEdge.hxx>
#include <BRepGProp.hxx>
#include <BRep_Builder.hxx>
#include <BRep_Tool.hxx>
#include <GProp_GProps.hxx>
#include <Geom2dAdaptor_Curve.hxx>
#include <Geom2d_BSplineCurve.hxx>
#include <GeomAdaptor_Surface.hxx>
#include <GeomProjLib.hxx>
#include <TopExp.hxx>
#include <TopoDS.hxx>

#include <internal/fill_boundary_face.hpp>
#include <internal/geometry_feature_support.hpp>

#include <algorithm>
#include <cmath>
#include <iomanip>
#include <set>
#include <sstream>

namespace occccad::kernel::detail {
using namespace geometry_features;
namespace {
constexpr double angle_limit = 1e-3;  // radians, independent of parametrization
struct Differential {
    gp_Pnt point;
    gp_Vec u, v, normal, uu, uv, vv;
    double jacobian;

    double curvature(const gp_Vec& direction) const {
        const double a = direction.Crossed(v).Dot(normal) / jacobian;
        const double b = u.Crossed(direction).Dot(normal) / jacobian;
        const double speed2 = (u * a + v * b).SquareMagnitude();
        if (speed2 < .5)
            throw std::invalid_argument("SURFACE_SUPPORT_SINGULAR_BOUNDARY");
        return normal.Dot(uu * (a * a) + uv * (2 * a * b) + vv * (b * b)) / speed2;
    }
};
Differential differential(const Handle(Geom_Surface) & surface, const gp_Pnt2d& p, int order) {
    Differential d;
    if (order == 2)
        surface->D2(p.X(), p.Y(), d.point, d.u, d.v, d.uu, d.vv, d.uv);
    else
        surface->D1(p.X(), p.Y(), d.point, d.u, d.v);
    d.normal = d.u.Crossed(d.v);
    d.jacobian = d.normal.Magnitude();
    if (!(d.jacobian > std::max(1e-30, 1e-12 * d.u.Magnitude() * d.v.Magnitude())))
        throw std::invalid_argument("SURFACE_SUPPORT_SINGULAR_BOUNDARY");
    d.normal /= d.jacobian;
    return d;
}
std::string diagnostic(const char* code, const SurfaceContact& c, const gp_Pnt& p, double angle,
                       double curvature) {
    std::ostringstream out;
    out << std::setprecision(12) << code << " boundary=" << c.id << " point_mm=" << p.X() << ","
        << p.Y() << "," << p.Z() << " angle_rad=" << angle << " curvature_per_mm=" << curvature;
    return out.str();
}
double length(const TopoDS_Shape& shape) {
    GProp_GProps props;
    BRepGProp::LinearProperties(shape, props);
    return props.Mass();
}
Handle(Geom2d_Curve)
    project(const TopoDS_Edge& edge, const Handle(Geom_Surface) & surface, double target) {
    double a, b;
    auto curve = BRep_Tool::Curve(edge, a, b);
    if (curve.IsNull())
        return {};
    return GeomProjLib::Curve2d(curve, a, b, surface, target);
}
double normal_angle(const gp_Vec& a, const gp_Vec& b) {
    return std::atan2(a.Crossed(b).Magnitude(), std::abs(a.Dot(b)));
}
double shape_operator_error(const Differential& a, const Differential& b) {
    const auto x = a.u.Normalized(), y = a.normal.Crossed(x);
    const double sign = a.normal.Dot(b.normal) < 0 ? -1. : 1.;
    auto diff = [&](const gp_Vec& t) { return a.curvature(t) - sign * b.curvature(t); };
    const double xx = diff(x), yy = diff(y), mean = (xx + yy) / 2;
    return std::abs(mean) + std::hypot((xx - yy) / 2, diff((x + y).Normalized()) - mean);
}
}  // namespace
// In chart coordinates, N dot (X + Z*h_x) = 0. Differentiate once
// more: (N dot Z)*h_xx = II(X + Z*h_x, X + Z*h_x), likewise for xy, yy.
// The derivatives of physical height are scaled to the unit fitting rectangle.
std::optional<std::array<double, 5>> fill_graph_derivatives(const SurfaceContact& c, double t,
                                                            const gp_Ax3& frame, double width,
                                                            double height) {
    auto d = differential(BRep_Tool::Surface(c.face), c.pcurve->Value(t), c.order);
    gp_Vec z(frame.Direction()), x(frame.XDirection()), y(frame.YDirection());
    double nz = d.normal.Dot(z);
    if (std::abs(nz) < .05)
        return {};
    double hx = -d.normal.Dot(x) / nz, hy = -d.normal.Dot(y) / nz;
    std::array<double, 5> jet{hx * width, hy * height, 0, 0, 0};
    if (c.order == 2) {
        x = (x + z * hx) * width;
        y = (y + z * hy) * height;
        auto ii = [&](const gp_Vec& v) {
            return d.curvature(v.Normalized()) * v.SquareMagnitude() / nz;
        };
        jet[2] = ii(x);
        jet[4] = ii(y);
        jet[3] = (ii(x + y) - jet[2] - jet[4]) / 2;
    }
    return jet;
}
std::pair<gp_Vec, gp_Vec> bridge_contact_jet(const SurfaceContact& c, double t,
                                             const gp_Vec& chord) {
    const auto d = differential(BRep_Tool::Surface(c.face), c.pcurve->Value(t), c.order);
    auto across = chord - d.normal * chord.Dot(d.normal);
    if (across.Magnitude() <= Precision::Confusion())
        throw std::invalid_argument("SURFACE_SUPPORT_SINGULAR_BOUNDARY");
    across.Normalize();
    const double gap = chord.Magnitude();
    return {across * gap, c.order == 2 ? d.normal * (d.curvature(across) * gap * gap) : gp_Vec{}};
}
std::string rectangular_contact_error(const TopoDS_Face& face,
                                      const std::vector<TopoDS_Edge>& edges,
                                      const std::vector<SurfaceContact>& contacts, double target,
                                      const std::function<void()>& check) {
    const gp_Pnt2d corners[] = {{0, 0}, {1, 0}, {1, 1}, {0, 1}};
    FillBoundaryFace result;
    result.face = face;
    const bool bridge = edges.size() == 2;
    if (!bridge && edges.size() != 4)
        return "SURFACE_BOUNDARY_CONTROL_INVALID";
    for (size_t i = 0; i < edges.size(); ++i) {
        const auto& edge = edges[i];
        double lo, hi;
        auto curve = BRep_Tool::Curve(edge, lo, hi);
        TColStd_Array1OfReal knots(1, 2);
        knots(1) = lo;
        knots(2) = hi;
        TColStd_Array1OfInteger mult(1, 2);
        mult.Init(2);
        TColgp_Array1OfPnt2d poles(1, 2);
        poles(1) = bridge ? gp_Pnt2d(0, i) : corners[i];
        poles(2) = bridge ? gp_Pnt2d(1, i) : corners[(i + 1) % 4];
        if (edge.Orientation() == TopAbs_REVERSED)
            std::swap(poles(1), poles(2));
        Handle(Geom2d_Curve) pc = new Geom2d_BSplineCurve(poles, knots, mult, 1);
        auto probe = BRepBuilderAPI_MakeEdge(curve, lo, hi).Edge();
        BRep_Builder().UpdateEdge(probe, pc, face, Precision::Confusion());
        auto dev = measure_curve_on_face(edge, probe, face);
        if (!dev || dev->distance > target)
            return "SURFACE_PATCH_BOUNDARY_DEVIATION";
        result.history.AddGenerated(edge, probe);
    }
    return inspect_surface_contacts(result, contacts, check);
}
// Reusing a support is an exact continuation candidate; every trim is independently
// checked in the original 3D curve parameter, including the unconstrained sides.
bool trim_contact_surface(const std::vector<TopoDS_Edge>& loop, const SurfaceContact& contact,
                          double target, const std::function<void()>& check,
                          FillBoundaryFace& out) {
    try {
        const auto surface = BRep_Tool::Surface(contact.face);
        std::vector<FillTrim> trims;
        std::optional<gp_Pnt2d> previous;
        for (const auto& edge : loop) {
            check();
            double lo, hi;
            auto pc = BRep_Tool::CurveOnSurface(edge, contact.face, lo, hi);
            if (edge.IsSame(contact.edge))
                pc = contact.pcurve;
            if (pc.IsNull())
                pc = project(edge, surface, target);
            if (pc.IsNull())
                return false;
            BRep_Tool::Range(edge, lo, hi);
            if (edge.Orientation() == TopAbs_REVERSED)
                std::swap(lo, hi);
            // Independent projections may choose neighbouring periodic tiles.
            // Translate by whole periods only, leaving the original 3D curve fixed.
            if (previous && (surface->IsUPeriodic() || surface->IsVPeriodic())) {
                auto from = pc->Value(lo);
                auto shift = [](double delta, double period) {
                    return std::round(delta / period) * period;
                };
                gp_Vec2d offset(
                    surface->IsUPeriodic() ? shift(previous->X() - from.X(), surface->UPeriod())
                                           : 0,
                    surface->IsVPeriodic() ? shift(previous->Y() - from.Y(), surface->VPeriod())
                                           : 0);
                if (offset.SquareMagnitude() > 0)
                    pc = Handle(Geom2d_Curve)::DownCast(pc->Translated(offset));
            }
            previous = pc->Value(hi);
            trims.push_back({edge, pc});
        }
        return trim_fill_support(surface, trims, target, check, out);
    } catch (const Standard_Failure&) {
        return false;
    }
}
std::vector<SurfaceContact> resolve_surface_contacts(
    const GeometryFeatureSpec& s, const std::vector<GeometryFeatureBuild>& inputs,
    const std::function<void()>& check) {
    std::vector<SurfaceContact> contacts;
    std::set<unsigned> seen;
    for (const auto& control : s.surface.boundaries) {
        check();
        if (control.boundary_index >= inputs.size() ||
            !seen.insert(control.boundary_index).second || control.id.empty() ||
            (control.continuity != "G0" && control.continuity != "G1" &&
             control.continuity != "G2"))
            throw std::invalid_argument("SURFACE_BOUNDARY_CONTROL_INVALID");
        if (control.continuity == "G0")
            continue;
        if (!control.support)
            throw std::invalid_argument("SURFACE_SUPPORT_REQUIRED");
        const auto support = read_geometry_input(*control.support);
        const auto faces = members(support.shape, TopAbs_FACE);
        if (faces.size() != 1)
            throw std::invalid_argument("SURFACE_SUPPORT_SINGLE_FACE_REQUIRED");
        const auto face = TopoDS::Face(faces.front());
        const auto& source = inputs[control.boundary_index];
        for (const auto& member : members(source.shape, TopAbs_EDGE)) {
            check();
            const auto edge = TopoDS::Edge(member);
            const auto ref = key(named(source, edge).ref);
            auto owned =
                std::find_if(support.named.begin(), support.named.end(), [&](const auto& n) {
                    return n.shape.ShapeType() == TopAbs_EDGE && key(n.ref) == ref &&
                           contains(face, n.shape);
                });
            double a, b;
            Handle(Geom2d_Curve) pc;
            if (owned != support.named.end())
                pc = BRep_Tool::CurveOnSurface(TopoDS::Edge(owned->shape), face, a, b);
            if (pc.IsNull())
                pc = project(edge, BRep_Tool::Surface(face), s.surface.tolerance);
            if (pc.IsNull())
                throw std::invalid_argument("SURFACE_BOUNDARY_NOT_ON_SUPPORT");
            auto curve = BRep_Tool::Curve(edge, a, b);
            TopoDS_Edge probe = BRepBuilderAPI_MakeEdge(curve, a, b).Edge();
            BRep_Builder().UpdateEdge(probe, pc, face, Precision::Confusion());
            auto dev = measure_curve_on_face(edge, probe, face);
            if (!dev || dev->distance > s.surface.tolerance)
                throw std::invalid_argument("SURFACE_BOUNDARY_NOT_ON_SUPPORT");
            if (owned == support.named.end() && !control.support->plane) {
                // Extracted and trimmed curves can have different identities and parameter
                // ranges. Intersect their finite edge with the trimmed face, including holes.
                BRepAlgoAPI_Common common(edge, face);
                if (!common.IsDone() || members(common.Shape(), TopAbs_EDGE).empty() ||
                    std::abs(length(common.Shape()) - length(edge)) > Precision::Confusion())
                    throw std::invalid_argument("SURFACE_BOUNDARY_NOT_ON_SUPPORT");
            }
            contacts.push_back({edge, face, pc, control.continuity == "G2" ? 2 : 1, control.id});
        }
    }
    return contacts;
}
void inspect_surface_corners(const std::vector<TopoDS_Edge>& loop,
                             const std::vector<SurfaceContact>& contacts) {
    if (contacts.empty())
        return;
    double scale = 0;
    for (const auto& e : loop)
        scale += length(e) / (2 * M_PI);
    for (const auto& c : contacts) {
        const auto it =
            std::find_if(loop.begin(), loop.end(), [&](const auto& e) { return e.IsSame(c.edge); });
        if (it == loop.end())
            throw std::invalid_argument("SURFACE_BOUNDARY_CONTROL_INVALID");
        const size_t i = it - loop.begin();
        BRepAdaptor_Curve curve(*it);
        for (bool end : {false, true}) {
            const double t = (it->Orientation() == TopAbs_REVERSED) != end ? curve.LastParameter()
                                                                           : curve.FirstParameter();
            const auto support =
                differential(BRep_Tool::Surface(c.face), c.pcurve->Value(t), c.order);
            const auto& neighbor = loop[(i + (end ? 1 : loop.size() - 1)) % loop.size()];
            BRepAdaptor_Curve next(neighbor);
            const double q = (neighbor.Orientation() == TopAbs_REVERSED) != !end
                                 ? next.LastParameter()
                                 : next.FirstParameter();
            gp_Pnt p;
            gp_Vec v, acc;
            if (c.order == 2)
                next.D2(q, p, v, acc);
            else
                next.D1(q, p, v);
            if (v.SquareMagnitude() < 1e-28)
                throw std::invalid_argument("SURFACE_SUPPORT_SINGULAR_BOUNDARY");
            const auto tangent = v.Normalized();
            double angle = std::asin(std::clamp(std::abs(support.normal.Dot(tangent)), 0., 1.));
            auto other = std::find_if(contacts.begin(), contacts.end(),
                                      [&](const auto& x) { return x.edge.IsSame(neighbor); });
            double error = 0;
            if (other != contacts.end()) {
                auto adjacent = differential(BRep_Tool::Surface(other->face),
                                             other->pcurve->Value(q), other->order);
                angle = std::max(angle, normal_angle(support.normal, adjacent.normal));
                if (angle <= angle_limit && c.order == 2 && other->order == 2)
                    error = shape_operator_error(support, adjacent);
            }
            if (angle <= angle_limit && c.order == 2)
                error = std::max(error, std::abs(support.curvature(tangent) -
                                                 acc.Dot(support.normal) / v.SquareMagnitude()));
            if (angle > angle_limit || error * scale > .002)
                throw std::invalid_argument(
                    diagnostic("SURFACE_FILL_CORNER_CONFLICT", c, p, angle, error));
        }
    }
}
std::string inspect_surface_contacts(const FillBoundaryFace& candidate,
                                     const std::vector<SurfaceContact>& contacts,
                                     const std::function<void()>& check,
                                     SurfaceContactMetrics* metrics) try {
    if (contacts.empty())
        return {};
    const double scale = std::max(length(candidate.face) / (2 * M_PI), Precision::Confusion());
    for (const auto& c : contacts) {
        const auto& generated = candidate.history.Generated(c.edge);
        if (generated.Extent() != 1 || generated.First().ShapeType() != TopAbs_EDGE)
            return "SURFACE_FILL_CONTACT_HISTORY_MISSING";
        const auto edge = TopoDS::Edge(generated.First());
        double lo, hi;
        const auto pc = BRep_Tool::CurveOnSurface(edge, candidate.face, lo, hi);
        if (pc.IsNull())
            return "SURFACE_FILL_CONTACT_HISTORY_MISSING";
        const auto surface = BRep_Tool::Surface(candidate.face),
                   support = BRep_Tool::Surface(c.face);
        BRepAdaptor_Curve curve(edge, candidate.face);
        Adaptor3d_CurveOnSurface source(new Geom2dAdaptor_Curve(c.pcurve, lo, hi),
                                        new GeomAdaptor_Surface(support));
        std::vector<double> knots{lo, hi};
        auto add_breaks = [&](auto& path) {
            const int count = path.NbIntervals(GeomAbs_C2);
            if (count > 128)
                return false;
            TColStd_Array1OfReal intervals(1, count + 1);
            path.Intervals(intervals, GeomAbs_C2);
            for (int i = 2; i <= count; ++i)
                if (lo < intervals(i) && intervals(i) < hi)
                    knots.push_back(intervals(i));
            return true;
        };
        if (!add_breaks(curve) || !add_breaks(source))
            return "SURFACE_CONTROL_BUDGET";
        std::sort(knots.begin(), knots.end());
        knots.erase(std::unique(knots.begin(), knots.end()), knots.end());
        for (size_t span = 0; span + 1 < knots.size(); ++span) {
            // Include endpoints and both sides of every result continuity interval.
            // Subdivide intervals where the normalized residual varies rapidly.
            auto sample = [&](double t) {
                check();
                auto a = differential(support, c.pcurve->Value(t), c.order);
                auto b = differential(surface, pc->Value(t), c.order);
                const double angle = normal_angle(a.normal, b.normal);
                double error = 0;
                if (angle <= angle_limit && c.order == 2)
                    error = shape_operator_error(a, b);
                if (metrics) {
                    ++metrics->samples;
                    metrics->maxAngle = std::max(metrics->maxAngle, angle);
                    metrics->maxCurvature = std::max(metrics->maxCurvature, error);
                    metrics->sumAngle += angle;
                    metrics->sumCurvature += error;
                }
                double ratio = std::max(angle / angle_limit, error * scale / .002);
                return std::make_pair(ratio, ratio <= 1
                                                 ? std::string{}
                                                 : diagnostic("SURFACE_FILL_CONTACT_RESIDUAL", c,
                                                              a.point, angle, error));
            };
            auto visit = [&](auto&& self, double l, double r, double left, double right,
                             int level) -> std::string {
                const auto mid = (l + r) / 2;
                auto [value, msg] = sample(mid);
                if (!(value <= 1))
                    return msg;
                if (level < 3 || (level < 7 && (std::abs(left - right) > .1 ||
                                                std::abs(value - (left + right) / 2) > .025))) {
                    auto err = self(self, l, mid, left, value, level + 1);
                    if (!err.empty())
                        return err;
                    return self(self, mid, r, value, right, level + 1);
                }
                return {};
            };
            const double l = knots[span], r = knots[span + 1];
            if (span > 0) {
                auto [ratio, error] = sample(std::nextafter(l, r));
                if (!(ratio <= 1))
                    return error;
            }
            if (span + 2 < knots.size()) {
                auto [ratio, error] = sample(std::nextafter(r, l));
                if (!(ratio <= 1))
                    return error;
            }
            auto left = sample(l), right = sample(r);
            if (!(left.first <= 1))
                return left.second;
            if (!(right.first <= 1))
                return right.second;
            auto error = visit(visit, l, r, left.first, right.first, 0);
            if (!error.empty())
                return error;
        }
    }
    return {};
} catch (const Standard_Failure&) {
    return "SURFACE_SUPPORT_SINGULAR_BOUNDARY";
} catch (const std::invalid_argument& e) {
    return e.what();
}
}  // namespace occccad::kernel::detail
