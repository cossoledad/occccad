#include <BRepAdaptor_Curve.hxx>
#include <BRepAlgoAPI_Check.hxx>
#include <BRepCheck_Analyzer.hxx>
#include <BRepGProp.hxx>
#include <BRepOffsetAPI_MakeFilling.hxx>
#include <BRep_Builder.hxx>
#include <GProp_GProps.hxx>
#include <TopoDS.hxx>

#include <internal/fill_boundary_face.hpp>

#include <algorithm>
#include <cmath>
#include <iomanip>
#include <limits>
#include <sstream>
#include <stdexcept>

namespace occccad::kernel::detail {
namespace {
struct PlateResolution {
    int points = 15, degree = 8, segments = 16;
    double target;
};
struct Residual {
    double plate, boundary = 0;
    std::optional<gp_Pnt> worst;
};

std::optional<Residual> inspect(BRepOffsetAPI_MakeFilling& op, const TopoDS_Face& face,
                                const std::vector<TopoDS_Edge>& loop,
                                const std::function<void()>& check) {
    Residual r{op.G0Error(), 0, {}};
    if (!std::isfinite(r.plate))
        return {};
    for (const auto& edge : loop) {
        check();
        const auto& generated = op.Generated(edge);
        if (generated.Extent() != 1 || generated.First().ShapeType() != TopAbs_EDGE)
            return {};
        auto dev = measure_curve_on_face(edge, TopoDS::Edge(generated.First()), face);
        if (!dev)
            return {};
        if (dev->distance > r.boundary) {
            r.boundary = dev->distance;
            r.worst = dev->point;
        }
    }
    return r;
}
// For a nearly flat rim the projected signed area is an independent lower
// bound. Detect excess interior area (a plate bulge or fold invisible to G0).
// Refine the projected polygon once so discretization error is accounted for.
bool plausible_plate_area(const std::vector<TopoDS_Edge>& loop, const TopoDS_Face& face,
                          const std::function<void()>& check) {
    std::vector<gp_Vec> chords;
    gp_Vec coarse, fine;
    const BRepAdaptor_Curve first(loop.front());
    const gp_Pnt origin = first.Value(first.FirstParameter());
    for (const auto& edge : loop) {
        check();
        BRepAdaptor_Curve curve(edge);
        const int intervals = curve.NbIntervals(GeomAbs_C1);
        if (intervals > 64)
            return true;
        TColStd_Array1OfReal knots(1, intervals + 1);
        curve.Intervals(knots, GeomAbs_C1);
        const double sense = edge.Orientation() == TopAbs_REVERSED ? -1. : 1.;
        for (int k = 1; k <= intervals; ++k) {
            gp_Pnt p = curve.Value(knots(k)), prev = p;
            for (int j = 1; j <= 16; ++j) {
                const auto q = curve.Value(knots(k) + (knots(k + 1) - knots(k)) * j / 16);
                chords.emplace_back(p, q);
                fine += gp_Vec(origin, p).Crossed(gp_Vec(origin, q)) * sense;
                if (j % 2 == 0) {
                    coarse += gp_Vec(origin, prev).Crossed(gp_Vec(origin, q)) * sense;
                    prev = q;
                }
                p = q;
            }
        }
    }
    if (fine.Magnitude() <= Precision::SquareConfusion())
        return true;
    const gp_Dir normal(fine);
    double slope = 0;
    for (const auto& v : chords)
        if (v.Magnitude() > Precision::Confusion())
            slope = std::max(slope, std::abs(v.Dot(normal)) / v.Magnitude());
    if (slope > .03)
        return true;
    const double projected = fine.Magnitude() / 2;
    const double quadrature = (fine - coarse).Magnitude() / 2;
    GProp_GProps props;
    BRepGProp::SurfaceProperties(face, props, 1e-6);
    return props.Mass() <= projected * (1 + std::max(.001, 8 * slope * slope)) + 2 * quadrature;
}
}  // namespace

FillBoundaryFace solve_fill_loop(const std::vector<TopoDS_Edge>& loop, double target,
                                 double acceptance, bool managed,
                                 const std::function<void()>& check, FillSearchStats* stats,
                                 const std::vector<SurfaceContact>& contacts) {
    if (loop.empty())
        throw std::invalid_argument("SURFACE_FILL_CLOSED_BOUNDARY_REQUIRED");
    std::string continuityError;
    auto accepted = [&](const FillBoundaryFace& candidate) {
        auto error = inspect_surface_contacts(candidate, contacts, check);
        if (error.empty())
            return true;
        continuityError = std::move(error);
        return false;
    };
    inspect_surface_corners(loop, contacts);
    FillBoundaryFace direct;
    TopTools_IndexedMapOfShape tested;
    for (const auto& contact : contacts) {
        if (tested.Contains(contact.face))
            continue;
        if (tested.Extent() >= 4)
            break;
        tested.Add(contact.face);
        if (trim_contact_surface(loop, contact, target, check, direct) && accepted(direct))
            return direct;
    }
    for (auto support : {FillSupport::plane, FillSupport::ruled, FillSupport::four_sided}) {
        check();
        if (stats)
            ++stats->directSupports;
        if (build_fill_boundary_face(loop, target, support, check, direct) && accepted(direct))
            return direct;
    }
    if (build_projected_fill(loop, target, check, direct, stats, contacts, acceptance))
        return direct;

    TopTools_ListOfShape args;
    for (const auto& edge : loop)
        args.Append(edge);
    double best = std::numeric_limits<double>::infinity();
    std::optional<Residual> evidence;
    bool invalid = false;
    bool excessive_area = false;
    PlateResolution resolution{15, 8, 16, managed ? std::min(target, 1e-5) : target};
    const int passes = !contacts.empty() && loop.size() <= 16 ? 3 : loop.size() <= 32 ? 2 : 1;
    for (int pass = 0; pass < passes; ++pass) {
        check();
        if (pass == 2)
            resolution = {47, 12, 48, resolution.target * .5};
        try {
            BRepOffsetAPI_MakeFilling op(3, resolution.points, 3, false, 1e-8, resolution.target,
                                         contacts.empty() ? 1e-3 : 1e-4,
                                         contacts.empty() ? 1e-3 : 1e-4, resolution.degree,
                                         resolution.segments);
            for (const auto& edge : loop) {
                check();
                const auto contact =
                    std::find_if(contacts.begin(), contacts.end(),
                                 [&](const auto& c) { return c.edge.IsSame(edge); });
                if (contact == contacts.end()) {
                    op.Add(edge, GeomAbs_C0, true);
                } else {
                    // This edge belongs to the private evaluation snapshot. Attach the same
                    // verified parameter curve used by the independent contact checks.
                    BRep_Builder().UpdateEdge(edge, contact->pcurve, contact->face,
                                              BRep_Tool::Tolerance(edge));
                    op.Add(edge, contact->face, contact->order == 2 ? GeomAbs_G2 : GeomAbs_G1,
                           true);
                }
            }
            if (stats)
                ++stats->plateBuilds;
            op.Build();
            check();
            if (!op.IsDone() || op.Shape().IsNull()) {
                resolution = {31, 10, 32, resolution.target};
                continue;
            }
            auto face = TopoDS::Face(op.Shape());
            auto residual = inspect(op, face, loop, check);
            if (!residual)
                break;
            const double error = std::max(residual->plate, residual->boundary);
            if (error < best) {
                best = error;
                evidence = residual;
            }
            if (error <= acceptance) {
                if (BRepCheck_Analyzer(face).IsValid() &&
                    BRepAlgoAPI_Check(face, false, true).IsValid()) {
                    if (!plausible_plate_area(loop, face, check)) {
                        excessive_area = true;
                        break;
                    }
                    FillBoundaryFace candidate{face, BRepTools_History(args, op)};
                    if (accepted(candidate))
                        return candidate;
                    resolution = {31, 10, 32, resolution.target};
                    continue;
                } else
                    invalid = true;
            }
            // Plate constraints and final spline/trim error are observed separately.
            // Grow the approximation space only for measured representation loss.
            // Cap expensive refinements on large imported loops.
            if (residual->boundary > target && residual->boundary > 2 * residual->plate) {
                resolution.degree = 10;
                resolution.segments = 32;
            }
            if (residual->plate > resolution.target)
                resolution.points = 31;
            if (resolution.points == 15 && resolution.degree == 8)
                break;
        } catch (const Standard_Failure&) {
            resolution = {31, 10, 32, resolution.target};
        }
    }
    if (!continuityError.empty())
        throw std::invalid_argument(continuityError);
    if (excessive_area)
        throw std::invalid_argument("SURFACE_FILL_EXCESS_INTERIOR_AREA");
    if (invalid)
        throw std::invalid_argument("SURFACE_SELF_INTERSECTION_OR_INVALID_RESULT:SURFACE_FILL");
    if (evidence) {
        std::ostringstream msg;
        msg << std::setprecision(12)
            << (managed ? "SURFACE_FILL_INPUT_ACCURACY_LIMIT"
                        : "SURFACE_FILL_G0_TOLERANCE_EXCEEDED")
            << " limit_mm=" << acceptance << " best_mm=" << best;
        if (evidence->boundary > acceptance && evidence->worst) {
            const auto& p = *evidence->worst;
            msg << " point_mm=" << p.X() << "," << p.Y() << "," << p.Z();
        }
        msg << " plate_mm=" << evidence->plate << " boundary_mm=" << evidence->boundary;
        throw std::invalid_argument(msg.str());
    }
    throw std::invalid_argument("SURFACE_FILL_FAILED");
}
}  // namespace occccad::kernel::detail
