// A single trimmed tensor-product graph. Arbitrary boundary segments enter as
// curves in a common chart; no assignment to the sides of a rectangle is needed.
#include <BRepAdaptor_Curve.hxx>
#include <BRepClass_FaceClassifier.hxx>
#include <BRepTools.hxx>
#include <BRep_Tool.hxx>
#include <BndLib_Add2dCurve.hxx>
#include <Bnd_Box2d.hxx>
#include <ElSLib.hxx>
#include <GCPnts_QuasiUniformAbscissa.hxx>
#include <Geom2d_BSplineCurve.hxx>
#include <GeomAPI.hxx>
#include <GeomLProp_SLProps.hxx>
#include <GeomProjLib.hxx>
#include <Geom_BSplineSurface.hxx>
#include <Geom_Plane.hxx>
#include <Geom_TrimmedCurve.hxx>
#include <math_Householder.hxx>

#include <internal/fill_boundary_face.hpp>

#include <algorithm>
#include <cmath>

namespace occccad::kernel::detail {
namespace {
using Loop = std::vector<TopoDS_Edge>;
struct Boundary {
    gp_Pnt centroid;
    std::vector<double> weights;
    std::vector<gp_Pnt> points;
    struct Station {
        size_t sample;
        const SurfaceContact* contact;
        double parameter;
    };
    std::vector<Station> stations;
    gp_Vec area;
    std::vector<gp_Vec> bows;
};

Boundary sample(const Loop& loop, const std::function<void()>& check,
                const std::vector<SurfaceContact>& contacts) {
    Boundary boundary;
    for (const auto& edge : loop) {
        check();
        auto contact = std::find_if(contacts.begin(), contacts.end(),
                                    [&](const auto& c) { return c.edge.IsSame(edge); });
        BRepAdaptor_Curve curve(edge);
        if (curve.GetType() == GeomAbs_BSplineCurve && curve.NbPoles() > 256)
            return {};
        double a = curve.FirstParameter(), b = curve.LastParameter();
        if (edge.Orientation() == TopAbs_REVERSED)
            std::swap(a, b);
        const auto mid = curve.Value((a + b) / 2);
        const gp_Pnt chord_mid((curve.Value(a).XYZ() + curve.Value(b).XYZ()) / 2);
        boundary.bows.emplace_back(chord_mid, mid);
        // The two end tangents of a polynomial parabola intersect at its
        // middle Bezier control point, independently of curve parameterization.
        gp_Pnt p, q;
        gp_Vec t, r;
        curve.D1(a, p, t);
        curve.D1(b, q, r);
        auto axis = t.Crossed(r);
        if (axis.SquareMagnitude() > 1e-12 * t.SquareMagnitude() * r.SquareMagnitude()) {
            const auto chord = gp_Vec(p, q);
            const double along = chord.Crossed(r).Dot(axis) / axis.SquareMagnitude();
            const auto pole = p.Translated(t * along);
            if (std::abs(chord.Dot(gp_Dir(axis))) <= Precision::Confusion() &&
                pole.Distance(p) < 4 * chord.Magnitude())
                boundary.bows.emplace_back(chord_mid, pole);
        }
        // Span endpoints matter for imported curves with clustered knots.
        const int count = curve.NbIntervals(GeomAbs_CN);
        if (count > 64)
            return {};
        TColStd_Array1OfReal knots(1, count + 1);
        curve.Intervals(knots, GeomAbs_CN);
        for (int k = 0; k < count; ++k) {
            const int i = a < b ? k + 1 : count + 1 - k;
            const double start = knots(i), end = knots(i + (a < b ? 1 : -1));
            GCPnts_QuasiUniformAbscissa abscissa(curve, 17, std::min(start, end),
                                                 std::max(start, end));
            if (!abscissa.IsDone() || abscissa.NbPoints() != 17)
                return {};
            for (int j = 0; j < 16; ++j) {
                double parameter = abscissa.Parameter(start < end ? 1 + j : 17 - j);
                if (contact != contacts.end() && j % 2 == 1)
                    boundary.stations.push_back({boundary.points.size(), &*contact, parameter});
                boundary.points.push_back(curve.Value(parameter));
            }
        }
        if (boundary.points.size() > 1024)
            return {};
    }
    if (boundary.points.empty())
        return {};
    const auto& base = boundary.points.front();
    for (size_t i = 0; i < boundary.points.size(); ++i)
        boundary.area +=
            gp_Vec(base, boundary.points[i])
                .Crossed(gp_Vec(base, boundary.points[(i + 1) % boundary.points.size()]));
    // Composite trapezoidal weights in physical space keep a long span
    // from losing influence when its neighbour is partitioned into short edges.
    boundary.weights.resize(boundary.points.size());
    gp_XYZ center;
    double perimeter = 0;
    for (size_t i = 0; i < boundary.points.size(); ++i) {
        size_t j = (i + 1) % boundary.points.size();
        const auto& p = boundary.points[i];
        const auto& q = boundary.points[j];
        const double w = p.Distance(q);
        center += ((p.XYZ() - base.XYZ()) + (q.XYZ() - base.XYZ())) * (.5 * w);
        boundary.weights[i] += .5 * w;
        boundary.weights[j] += .5 * w;
        perimeter += w;
    }
    if (perimeter <= Precision::Confusion())
        return {};
    boundary.centroid = gp_Pnt(base.XYZ() + center / perimeter);
    for (auto& w : boundary.weights)
        w = std::sqrt(w * boundary.points.size() / perimeter);
    std::stable_sort(boundary.bows.begin(), boundary.bows.end(),
                     [](auto a, auto b) { return a.SquareMagnitude() > b.SquareMagnitude(); });
    return boundary;
}

struct Chart {
    gp_Pln plane;
    double umin, vmin, width, height;
    struct Derivative {
        size_t i;
        int du, dv;
        double target;
    };
    std::vector<Derivative> derivatives;
    std::vector<gp_XYZ> samples;  // normalized u,v and physical height
};

std::optional<Chart> chart(const Boundary& b, const gp_Dir& normal,
                           std::optional<gp_Vec> tangent = {}) {
    const auto& centroid = b.centroid;
    gp_Vec longest;
    for (const auto& p : b.points) {
        auto v = gp_Vec(centroid, p);
        v -= gp_Vec(normal) * v.Dot(normal);
        if (v.SquareMagnitude() > longest.SquareMagnitude())
            longest = v;
    }
    if (tangent)
        longest = *tangent - gp_Vec(normal) * tangent->Dot(normal);
    if (longest.Magnitude() <= Precision::Confusion())
        return {};
    Chart c{gp_Pln(gp_Ax3(centroid, normal, longest)), 0, 0, 0, 0, {}, {}};
    double umax = -RealLast(), vmax = -RealLast();
    c.umin = c.vmin = RealLast();
    for (const auto& p : b.points) {
        double u, v;
        ElSLib::Parameters(c.plane, p, u, v);
        c.samples.emplace_back(u, v, gp_Vec(centroid, p).Dot(normal));
        c.umin = std::min(c.umin, u);
        umax = std::max(umax, u);
        c.vmin = std::min(c.vmin, v);
        vmax = std::max(vmax, v);
    }
    c.width = umax - c.umin;
    c.height = vmax - c.vmin;
    if (std::min(c.width, c.height) <= Precision::Confusion() ||
        std::abs(b.area.Dot(normal)) < 1e-6 * c.width * c.height)
        return {};
    // Leave the trim inside the representable chart, including between samples.
    c.umin -= 0.05 * c.width;
    c.vmin -= 0.05 * c.height;
    c.width *= 1.1;
    c.height *= 1.1;
    for (auto& p : c.samples) {
        p.SetX((p.X() - c.umin) / c.width);
        p.SetY((p.Y() - c.vmin) / c.height);
    }
    for (const auto& station : b.stations) {
        auto jet = fill_graph_derivatives(*station.contact, station.parameter, c.plane.Position(),
                                          c.width, c.height);
        if (!jet)
            return {};
        constexpr int du[] = {1, 0, 2, 1, 0}, dv[] = {0, 1, 0, 1, 2};
        for (int i = 0; i < (station.contact->order == 2 ? 5 : 2); ++i)
            c.derivatives.push_back({station.sample, du[i], dv[i], (*jet)[i]});
    }
    return c;
}

double choose(int n, int k) {
    if (k > n)
        return 0;
    double result = 1;
    for (int i = 0; i < k; ++i)
        result *= static_cast<double>(n - i) / (i + 1);
    return result;
}

// Use total-degree polynomials: rotating the in-plane frame must not change
// the space of possible surfaces. A tensor biquadratic alone, for instance,
// also admits certain (frame-dependent) cubic and quartic bubble functions.
// Select free coefficients with a quadrature of the physical thin-plate
// seminorm (uu, sqrt(2) uv, vv). Solve by QR, then change basis algebraically.
Handle(Geom_BSplineSurface)
    fit(const Chart& c, const std::vector<double>& weights, int d, double target) {
    const int n = d + 1, count = static_cast<int>(c.samples.size());
    std::vector<std::pair<int, int>> powers;
    for (int k = 0; k <= d; ++k)
        for (int i = 0; i <= k; ++i)
            powers.emplace_back(i, k - i);
    const int cols = static_cast<int>(powers.size());
    const int rows = count + static_cast<int>(c.derivatives.size()) + 3 * d * d;
    math_Matrix matrix(1, rows, 1, cols, 0.);
    math_Vector rhs(1, rows, 0.);
    int row = 0;
    for (const auto& p : c.samples) {
        const double weight = weights[row];
        rhs(++row) = weight * p.Z();
        for (int j = 0; j < cols; ++j) {
            auto [a, b] = powers[j];
            matrix(row, j + 1) = weight * std::pow(p.X(), a) * std::pow(p.Y(), b);
        }
    }
    for (const auto& derivative : c.derivatives) {
        const auto& p = c.samples[derivative.i];
        const double w = weights[derivative.i];
        rhs(++row) = w * derivative.target;
        for (int j = 0; j < cols; ++j) {
            auto [a, b] = powers[j];
            if (a < derivative.du || b < derivative.dv)
                continue;
            double coefficient = w;
            for (int i = 0; i < derivative.du; ++i)
                coefficient *= a - i;
            for (int i = 0; i < derivative.dv; ++i)
                coefficient *= b - i;
            matrix(row, j + 1) = coefficient * std::pow(p.X(), a - derivative.du) *
                                 std::pow(p.Y(), b - derivative.dv);
        }
    }
    const double length = std::min(c.width, c.height);
    const double penalty = 1e-7 * std::sqrt(static_cast<double>(count)) / d;
    const double wu = penalty * std::pow(length / c.width, 2);
    const double wv = penalty * std::pow(length / c.height, 2);
    for (int i = 0; i < d; ++i)
        for (int j = 0; j < d; ++j) {
            const double u = (i + .5) / d, v = (j + .5) / d;
            for (int k = 0; k < cols; ++k) {
                auto [a, b] = powers[k];
                if (a >= 2)
                    matrix(row + 1, k + 1) = wu * a * (a - 1) * std::pow(u, a - 2) * std::pow(v, b);
                if (b >= 2)
                    matrix(row + 2, k + 1) = wv * b * (b - 1) * std::pow(u, a) * std::pow(v, b - 2);
                if (a && b)
                    matrix(row + 3, k + 1) =
                        std::sqrt(2 * wu * wv) * a * b * std::pow(u, a - 1) * std::pow(v, b - 1);
            }
            row += 3;
        }
    math_Householder qr(matrix, rhs, 1e-18);
    if (!qr.IsDone())
        return {};
    const auto& coeff = qr.AllValues();
    for (int r = 1; r <= count; ++r) {
        double z = 0;
        for (int k = 1; k <= cols; ++k)
            z += matrix(r, k) * coeff(k, 1);
        if (!std::isfinite(z) || std::abs(z - rhs(r)) > weights[r - 1] * target)
            return {};
    }
    TColgp_Array2OfPnt net(1, n, 1, n);
    for (int i = 0; i < n; ++i)
        for (int j = 0; j < n; ++j) {
            const auto p =
                ElSLib::Value(c.umin + c.width * i / d, c.vmin + c.height * j / d, c.plane);
            double z = 0;
            for (int k = 0; k < cols; ++k) {
                auto [a, b] = powers[k];
                z += coeff(k + 1, 1) * choose(i, a) / choose(d, a) * choose(j, b) / choose(d, b);
            }
            if (!std::isfinite(z) || std::abs(z) > 8 * std::max(c.width, c.height))
                return {};
            net(i + 1, j + 1) = p.Translated(gp_Vec(c.plane.Axis().Direction()) * z);
        }
    TColStd_Array1OfReal u(1, 2), v(1, 2);
    u(1) = c.umin;
    u(2) = c.umin + c.width;
    v(1) = c.vmin;
    v(2) = c.vmin + c.height;
    TColStd_Array1OfInteger mult(1, 2);
    mult.Init(n);
    return new Geom_BSplineSurface(net, u, v, mult, mult, d, d);
}

Handle(Geom2d_Curve) project(const TopoDS_Edge& edge, const gp_Pln& plane) {
    double a, b;
    auto curve = BRep_Tool::Curve(edge, a, b);
    if (curve.IsNull())
        return {};
    if (BRepAdaptor_Curve(edge).GetType() == GeomAbs_Line) {
        TColgp_Array1OfPnt2d poles(1, 2);
        for (int i = 1; i <= 2; ++i) {
            double u, v;
            ElSLib::Parameters(plane, curve->Value(i == 1 ? a : b), u, v);
            poles(i) = {u, v};
        }
        TColStd_Array1OfReal knots(1, 2);
        knots(1) = a;
        knots(2) = b;
        TColStd_Array1OfInteger mult(1, 2);
        mult.Init(2);
        return new Geom2d_BSplineCurve(poles, knots, mult, 1);
    }
    const auto projected = GeomProjLib::ProjectOnPlane(
        new Geom_TrimmedCurve(curve, a, b), new Geom_Plane(plane), plane.Axis().Direction(), true);
    if (projected.IsNull())
        return {};
    return GeomAPI::To2d(projected, plane);
}
// Compare competing graphs of the same degree on the trimmed region. This
// quadrature is a fairness preference; topology and precision have separate gates.
double bending(const TopoDS_Face& face) {
    double a, b, c, d;
    BRepTools::UVBounds(face, a, b, c, d);
    auto surface = BRep_Tool::Surface(face);
    double energy = 0, area = 0;
    for (int i = 0; i < 9; ++i)
        for (int j = 0; j < 9; ++j) {
            gp_Pnt2d uv(a + (i + .5) * (b - a) / 9, c + (j + .5) * (d - c) / 9);
            if (BRepClass_FaceClassifier(face, uv, Precision::PConfusion()).State() != TopAbs_IN)
                continue;
            GeomLProp_SLProps props(surface, uv.X(), uv.Y(), 2, Precision::Confusion());
            if (!props.IsCurvatureDefined())
                return RealLast();
            const double jac = props.D1U().Crossed(props.D1V()).Magnitude();
            energy += jac * (std::pow(props.MinCurvature(), 2) + std::pow(props.MaxCurvature(), 2));
            area += jac;
        }
    return area > 0 ? energy / area : RealLast();
}
}  // namespace

bool build_projected_fill(const Loop& loop, double tolerance, const std::function<void()>& check,
                          FillBoundaryFace& out, FillSearchStats* stats,
                          const std::vector<SurfaceContact>& contacts, double acceptance) {
    if (loop.empty() || loop.size() > 64)
        return false;
    try {
        const auto boundary = sample(loop, check, contacts);
        if (boundary.points.empty() || boundary.area.Magnitude() <= Precision::SquareConfusion())
            return false;
        std::vector<gp_Dir> normals{gp_Dir(boundary.area)};
        for (const auto& station : boundary.stations) {
            const auto& c = *station.contact;
            auto uv = c.pcurve->Value(station.parameter);
            GeomLProp_SLProps props(BRep_Tool::Surface(c.face), uv.X(), uv.Y(), 1,
                                    Precision::Confusion());
            if (props.IsNormalDefined() &&
                std::none_of(normals.begin(), normals.end(),
                             [&](const auto& n) { return n.IsParallel(props.Normal(), 1e-8); }))
                normals.push_back(props.Normal());
            if (normals.size() >= 3)
                break;
        }
        for (const auto& bow : boundary.bows) {
            if (bow.Magnitude() <= Precision::Confusion())
                break;
            const gp_Dir dir(bow);
            if (std::none_of(normals.begin(), normals.end(),
                             [&](auto n) { return n.IsParallel(dir, 1e-8); }))
                normals.push_back(dir);
            if (normals.size() == 4)
                break;
        }
        std::vector<Chart> charts;
        for (const auto& dir : normals)
            if (auto c = chart(boundary, dir))
                charts.push_back(std::move(*c));
        if (!contacts.empty()) {
            const auto& contact = contacts.front();
            BRepAdaptor_Curve edge(contact.edge);
            double mid = (edge.FirstParameter() + edge.LastParameter()) / 2;
            gp_Pnt p;
            gp_Vec tangent;
            edge.D1(mid, p, tangent);
            auto uv = contact.pcurve->Value(mid);
            GeomLProp_SLProps props(BRep_Tool::Surface(contact.face), uv.X(), uv.Y(), 1,
                                    Precision::Confusion());
            if (props.IsNormalDefined())
                if (auto aligned = chart(boundary, props.Normal(), tangent))
                    charts.push_back(std::move(*aligned));
        }
        for (int degree : {2, 3, 5, 7, 9}) {
            if (degree > 5 && (contacts.empty() || boundary.points.size() > 256))
                break;
            // In the extended space reserve three quarters of the existing local
            // acceptance budget. This only governs the new edge's measured
            // representation error; source endpoints and contact gates stay fixed.
            const double trimTarget = degree > 5 ? std::max(tolerance, acceptance / 4) : tolerance;
            std::optional<FillBoundaryFace> best;
            double score = RealLast();
            for (const auto& c : charts) {
                check();
                try {
                    if (stats)
                        ++stats->graphFits;
                    auto surface = fit(c, boundary.weights, degree, trimTarget);
                    if (surface.IsNull())
                        continue;
                    std::vector<FillTrim> trims;
                    for (const auto& edge : loop) {
                        auto uv = project(edge, c.plane);
                        if (uv.IsNull())
                            break;
                        double a, b;
                        BRep_Tool::Range(edge, a, b);
                        Bnd_Box2d bounds;
                        BndLib_Add2dCurve::AddOptimal(uv, a, b, Precision::PConfusion(), bounds);
                        if (bounds.IsVoid())
                            break;
                        double u0, v0, u1, v1;
                        bounds.Get(u0, v0, u1, v1);
                        if (u0 < c.umin || v0 < c.vmin || u1 > c.umin + c.width ||
                            v1 > c.vmin + c.height)
                            break;
                        trims.push_back({edge, uv});
                    }
                    FillBoundaryFace candidate;
                    if (trims.size() != loop.size() ||
                        !trim_fill_support(surface, trims, trimTarget, check, candidate) ||
                        !inspect_surface_contacts(candidate, contacts, check).empty())
                        continue;
                    if (!best) {
                        best = std::move(candidate);
                        continue;
                    }
                    if (score == RealLast())
                        score = bending(best->face);
                    const double other = bending(candidate.face);
                    if (other < score) {
                        best = std::move(candidate);
                        score = other;
                    }
                } catch (const Standard_Failure&) {
                    // Singular projection of one edge invalidates only this chart.
                }
            }
            if (best) {
                out = std::move(*best);
                return true;
            }
        }
    } catch (const Standard_Failure&) {
    }
    return false;
}
}  // namespace occccad::kernel::detail
