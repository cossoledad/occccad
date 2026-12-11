#include <BRepAdaptor_Curve.hxx>
#include <BRepAdaptor_Surface.hxx>
#include <BRepAlgoAPI_Check.hxx>
#include <BRepBuilderAPI_MakeEdge.hxx>
#include <BRepBuilderAPI_Transform.hxx>
#include <BRepClass_FaceClassifier.hxx>
#include <BRepFill_CurveConstraint.hxx>
#include <BRepGProp.hxx>
#include <BRepOffsetAPI_MakeFilling.hxx>
#include <BRepPrimAPI_MakeCylinder.hxx>
#include <BRepTools.hxx>
#include <BRepLib.hxx>
#include <BRepCheck_Analyzer.hxx>
#include <BRepBuilderAPI_MakeFace.hxx>
#include <GCE2d_MakeSegment.hxx>
#include <Geom_CylindricalSurface.hxx>
#include <GeomConvert.hxx>
#include <Geom_RectangularTrimmedSurface.hxx>
#include <GeomAPI_ProjectPointOnSurf.hxx>
#include <STEPControl_Reader.hxx>
#include <STEPControl_Writer.hxx>
#include <Geom_SphericalSurface.hxx>
#include <Geom_ConicalSurface.hxx>
#include <BRep_Builder.hxx>
#include <BRep_Tool.hxx>
#include <GProp_GProps.hxx>
#include <GeomAPI_Interpolate.hxx>
#include <GeomLProp_SLProps.hxx>
#include <GeomPlate_BuildPlateSurface.hxx>
#include <GeomPlate_MakeApprox.hxx>
#include <GeomPlate_PlateG0Criterion.hxx>
#include <GeomPlate_Surface.hxx>
#include <Geom_BSplineSurface.hxx>
#include <Geom_BezierCurve.hxx>
#include <Geom_BezierSurface.hxx>
#include <Geom_Ellipse.hxx>
#include <TopExp.hxx>
#include <TopoDS.hxx>

#include <internal/fill_boundary_face.hpp>
#include <internal/geometry_feature_support.hpp>
#include <internal/occt_kernel.hpp>

#include <gtest/gtest.h>

#include <algorithm>
#include <array>
#include <chrono>
#include <filesystem>
#include <iostream>
#include <random>
#include <sstream>

namespace occccad::kernel {
namespace {
using namespace detail;
using Clock = std::chrono::steady_clock;
double elapsed(Clock::time_point start) {
    return std::chrono::duration<double, std::milli>(Clock::now() - start).count();
}

// Maximum sampled rate of change in principal curvature per mm, restricted
// to the trimmed interior. This is a quality observation, not a validity test.
double curvature_variation(const TopoDS_Face& face) {
    auto surface = BRep_Tool::Surface(face);
    double a, b, c, d, max_rate = 0;
    BRepTools::UVBounds(face, a, b, c, d);
    struct Curvature {
        gp_Pnt position;
        double lo, hi;
    };
    std::optional<Curvature> previous[17][17];
    for (int i = 0; i < 17; ++i)
        for (int j = 0; j < 17; ++j) {
            const gp_Pnt2d uv(a + (b - a) * (i + .5) / 17, c + (d - c) * (j + .5) / 17);
            if (BRepClass_FaceClassifier(face, uv, Precision::PConfusion()).State() != TopAbs_IN)
                continue;
            GeomLProp_SLProps props(surface, uv.X(), uv.Y(), 2, Precision::Confusion());
            if (!props.IsCurvatureDefined())
                continue;
            Curvature here{props.Value(), props.MinCurvature(), props.MaxCurvature()};
            for (const auto* other :
                 {i ? &previous[i - 1][j] : nullptr, j ? &previous[i][j - 1] : nullptr})
                if (other && *other) {
                    const auto& v = **other;
                    double spacing = here.position.Distance(v.position);
                    if (spacing > Precision::Confusion())
                        max_rate = std::max(
                            max_rate,
                            std::max(std::abs(here.lo - v.lo), std::abs(here.hi - v.hi)) / spacing);
                }
            previous[i][j] = here;
        }
    return max_rate;
}

void compare_plate_stages(const std::vector<TopoDS_Edge>& loop,const char* file,double gap) {
    constexpr double target = 1e-5;
    // Reproduce BRepFill_Filling's plate and approximation separately. OCCT
    // exposes G0Error on the public maker, but hides MakeApprox::ApproxError.
    GeomPlate_BuildPlateSurface plate(3, 15, 3, 1e-8, target, 1e-3, 1e-3, false);
    for (const auto& e : loop) {
        const Handle(Adaptor3d_Curve) c = new BRepAdaptor_Curve(e);
        plate.Add(new BRepFill_CurveConstraint(c, 0, 15, target));
    }
    plate.SetNbBounds(static_cast<int>(loop.size()));
    plate.Perform();
    ASSERT_TRUE(plate.IsDone());
    TColgp_SequenceOfXY uv;
    TColgp_SequenceOfXYZ xyz;
    plate.Disc2dContour(4, uv);
    plate.Disc3dContour(4, 0, xyz);
    GeomPlate_PlateG0Criterion criterion(uv, xyz, std::max(target, 10 * plate.G0Error()));
    GeomPlate_MakeApprox approx(plate.Surface(), criterion, target, 16, 8);
    BRepOffsetAPI_MakeFilling old(3, 15, 3, false, 1e-8, target, 1e-3, 1e-3, 8, 16);
    for (const auto& e : loop)
        old.Add(e, GeomAbs_C0, true);
    auto t = Clock::now();
    old.Build();
    const double old_ms = elapsed(t);
    ASSERT_TRUE(old.IsDone());
    std::cout << file << " gap_mm=" << gap << " plate_mm=" << old.G0Error()
              << " approx_mm=" << approx.ApproxError()
              << " criterion_mm=" << approx.CriterionError() << " plate_path_ms=" << old_ms
              << " final_edge_mm=";
    for (const auto& e : loop) {
        auto& list = old.Generated(e);
        ASSERT_EQ(list.Extent(), 1);
        auto d = measure_curve_on_face(e, TopoDS::Edge(list.First()), TopoDS::Face(old.Shape()));
        ASSERT_TRUE(d);
        std::cout << d->distance << " ";
    }
    double plate_boundary = 0, approx_boundary = 0;
    for (int i = 1; i <= static_cast<int>(loop.size()); ++i) {
        BRepAdaptor_Curve curve(loop[i - 1]);
        auto pc = plate.Curves2d()->Value(i);
        for (int j = 0; j <= 128; ++j) {
            auto parameter = curve.FirstParameter() +
                             (curve.LastParameter() - curve.FirstParameter()) * j / 128.;
            auto uvpoint = pc->Value(parameter);
            auto on_plate = plate.Surface()->Value(uvpoint.X(), uvpoint.Y());
            plate_boundary = std::max(plate_boundary, curve.Value(parameter).Distance(on_plate));
            approx_boundary =
                std::max(approx_boundary,
                         approx.Surface()->Value(uvpoint.X(), uvpoint.Y()).Distance(on_plate));
        }
    }
    std::cout << " plate_edge_sample_mm=" << plate_boundary
              << " approx_edge_sample_mm=" << approx_boundary
              << " plate_curvature_rate=" << curvature_variation(TopoDS::Face(old.Shape()));
    BRepOffsetAPI_MakeFilling refined(3, 31, 3, false, 1e-8, target, 1e-3, 1e-3, 10, 32);
    for (const auto& e : loop)
        refined.Add(e, GeomAbs_C0, true);
    t = Clock::now();
    refined.Build();
    const double refined_ms = elapsed(t);
    if (refined.IsDone()) {
        double worst = refined.G0Error();
        for (const auto& e : loop) {
            const auto& generated = refined.Generated(e);
            ASSERT_EQ(generated.Extent(), 1);
            const auto err = measure_curve_on_face(e, TopoDS::Edge(generated.First()),
                                                   TopoDS::Face(refined.Shape()));
            ASSERT_TRUE(err);
            worst = std::max(worst, err->distance);
        }
        std::cout << " refined_mm=" << worst << " refined_ms=" << refined_ms
                  << " refined_curvature_rate="
                  << curvature_variation(TopoDS::Face(refined.Shape()));
    }
}
void compare_boundary(const char* file, int first, FillSupport support) {
    OcctKernel kernel;
    auto bytes = kernel.serializeBrepr(
        kernel.loadStep((std::filesystem::path(OCCCCAD_MODEL_FIXTURE_DIR) / file).string()));
    std::istringstream stream(std::string(bytes.begin(), bytes.end()));
    TopoDS_Shape shape;
    BRep_Builder builder;
    BRepTools::Read(shape, stream, builder);
    TopTools_IndexedMapOfShape map;
    TopExp::MapShapes(shape, TopAbs_EDGE, map);
    ASSERT_EQ(map.Extent(), first + 3);
    std::vector<TopoDS_Edge> loop{TopoDS::Edge(map(first))}, pending;
    for (int i = first + 1; i <= map.Extent(); ++i)
        pending.push_back(TopoDS::Edge(map(i)));
    const auto end = [](const auto& e) { return BRep_Tool::Pnt(TopExp::LastVertex(e, true)); };
    const auto start = [](const auto& e) { return BRep_Tool::Pnt(TopExp::FirstVertex(e, true)); };
    double gap = 0;
    while (!pending.empty()) {
        auto pos = std::find_if(pending.begin(), pending.end(), [&](auto e) {
            return std::min(end(loop.back()).Distance(start(e)),
                            end(loop.back()).Distance(end(e))) <= Precision::Confusion();
        });
        ASSERT_NE(pos, pending.end());
        auto edge = *pos;
        if (end(loop.back()).Distance(end(edge)) < end(loop.back()).Distance(start(edge)))
            edge.Reverse();
        gap = std::max(gap, end(loop.back()).Distance(start(edge)));
        loop.push_back(edge);
        pending.erase(pos);
    }
    gap = std::max(gap, end(loop.back()).Distance(start(loop.front())));
    EXPECT_LE(gap, Precision::Confusion());
    constexpr double target = 1e-5;
    compare_plate_stages(loop, file, gap);
    FillBoundaryFace candidate;
    auto t = Clock::now();
    ASSERT_TRUE(build_fill_boundary_face(loop, target, support, [] {}, candidate));
    std::cout << " direct_ms=" << elapsed(t) << " direct_edge_mm=";
    for (const auto& e : loop) {
        auto& list = candidate.history.Generated(e);
        ASSERT_EQ(list.Extent(), 1);
        auto d = measure_curve_on_face(e, TopoDS::Edge(list.First()), candidate.face);
        ASSERT_TRUE(d);
        EXPECT_LE(d->distance, 1e-7);
        std::cout << d->distance << " ";
    }
    // Split a spatial rail, reverse traversal and rotate the selected start.
    // The face is invariant and each split interval still owns a distinct edge.
    double f, l;
    auto basis = BRep_Tool::Curve(loop.front(), f, l);
    const double cut = f + .37 * (l - f);
    std::vector<TopoDS_Edge> segmented(loop.begin() + 1, loop.end());
    auto left = BRepBuilderAPI_MakeEdge(basis, f, cut).Edge(),
         right = BRepBuilderAPI_MakeEdge(basis, cut, l).Edge();
    if (loop.front().Orientation() == TopAbs_REVERSED) {
        left.Reverse();
        right.Reverse();
        std::swap(left, right);
    }
    segmented.push_back(left);
    segmented.push_back(right);
    std::reverse(segmented.begin(), segmented.end());
    for (auto& edge : segmented)
        edge.Reverse();
    FillBoundaryFace divided;
    if (support == FillSupport::four_sided) {
        ASSERT_TRUE(build_fill_boundary_face(segmented, target, support, [] {}, divided));
        GProp_GProps before, after;
        BRepGProp::SurfaceProperties(candidate.face, before, 1e-8);
        BRepGProp::SurfaceProperties(divided.face, after, 1e-8);
        EXPECT_NEAR(before.Mass(), after.Mass(), 1e-5);
        for (const auto& edge : segmented)
            EXPECT_EQ(divided.history.Generated(edge).Extent(), 1);
    }
    const auto rate = curvature_variation(candidate.face);
    std::cout << " direct_curvature_rate=" << rate << std::endl;
    if (support == FillSupport::four_sided) {
        EXPECT_LT(rate, .5);
    }
    gp_Trsf shift;
    shift.SetTranslation(gp_Vec(1e7, -1e7, 1e7));
    std::vector<TopoDS_Edge> translated;
    for (const auto& e : loop)
        translated.push_back(TopoDS::Edge(BRepBuilderAPI_Transform(e, shift, true).Shape()));
    FillBoundaryFace far;
    ASSERT_TRUE(build_fill_boundary_face(translated, target, support, [] {}, far));
    for (const auto& e : translated) {
        const auto d =
            measure_curve_on_face(e, TopoDS::Edge(far.history.Generated(e).First()), far.face);
        ASSERT_TRUE(d);
        EXPECT_LT(d->distance, 1e-7);
    }
}
TEST(FillAccuracy, NarrowClearanceBoundsRepairAndFitAtLargeCoordinates) {
    using namespace geometry_features;
    for (double x : {0., 1e7}) {
        GeometryFeatureSpec spec;
        spec.operation = "SURFACE_FILL";
        std::vector<GeometryFeatureBuild> inputs;
        for (double y : {0., .0008}) {
            auto e = BRepBuilderAPI_MakeEdge(gp_Pnt(x, y, 0), gp_Pnt(x + 50, y, 0)).Edge();
            BRep_Builder().UpdateEdge(e, .004);
            GeometryFeatureBuild input;
            input.shape = e;
            inputs.push_back(input);
        }
        const auto policy = modeling_accuracy(spec, inputs, [] {});
        EXPECT_NEAR(policy.acceptance, .0002, 1e-8);
        EXPECT_LE(policy.repair, policy.acceptance);
        EXPECT_LE(policy.target, policy.acceptance);
    }
}
TEST(FillAccuracy, PeriodicSeamVerifiesBothPCurves) {
    TopTools_IndexedMapOfShape faces;
    TopExp::MapShapes(BRepPrimAPI_MakeCylinder(5, 12).Shape(), TopAbs_FACE, faces);
    unsigned seams = 0;
    for (int fi = 1; fi <= faces.Extent(); ++fi) {
        const auto& shape = faces(fi);
        const auto face = TopoDS::Face(shape);
        TopTools_IndexedMapOfShape edges;
        TopExp::MapShapes(face, TopAbs_EDGE, edges);
        for (int ei = 1; ei <= edges.Extent(); ++ei) {
            const auto& e = edges(ei);
            const auto edge = TopoDS::Edge(e);
            if (!BRep_Tool::IsClosed(edge, face))
                continue;
            auto d = measure_curve_on_face(edge, edge, face);
            ASSERT_TRUE(d);
            EXPECT_LT(d->distance, Precision::Confusion());
            ++seams;
        }
    }
    EXPECT_EQ(seams, 1u);
}
TEST(FillAccuracy, FourBoundaryConstructionStages) {
    compare_boundary("issue-4-fill.step", 1, FillSupport::ruled);
    compare_boundary("fill-four-splines.step", 3, FillSupport::four_sided);
}
// Arclength-weighted trapezoidal mean over 65 stations per edge. Separate
// from the GeomLib maximum, which is used for acceptance.
double sampled_mean(const std::vector<TopoDS_Edge>& loop, const FillBoundaryFace& result) {
    const auto surface = BRep_Tool::Surface(result.face);
    double total = 0, length = 0;
    for (const auto& edge : loop) {
        const auto generated = TopoDS::Edge(result.history.Generated(edge).First());
        double a, b;
        const auto pc = BRep_Tool::CurveOnSurface(generated, result.face, a, b);
        const BRepAdaptor_Curve source(edge);
        gp_Pnt previous;
        double previous_error = 0;
        for (int i = 0; i <= 64; ++i) {
            const double t = a + (b - a) * i / 64;
            const auto p = source.Value(t);
            const auto uv = pc->Value(t);
            const double err = p.Distance(surface->Value(uv.X(), uv.Y()));
            if (i) {
                const double ds = p.Distance(previous);
                length += ds;
                total += ds * (err + previous_error) / 2;
            }
            previous = p;
            previous_error = err;
        }
    }
    return total / length;
}
struct GraphMeasurement {
    double area = 0, worst = 0, mean = 0;
};
GraphMeasurement verify_graph(const std::vector<TopoDS_Edge>& loop, double tolerance) {
    GraphMeasurement m;
    FillBoundaryFace result;
    auto start = Clock::now();
    FillSearchStats stats;
    if (!build_projected_fill(loop, tolerance, [] {}, result, &stats)) {
        ADD_FAILURE() << "no accepted chart, edges=" << loop.size();
        return m;
    }
    const auto ms = elapsed(start);
    for (const auto& e : loop) {
        const auto& generated = result.history.Generated(e);
        if (generated.Extent() != 1) {
            ADD_FAILURE() << "edge history";
            return m;
        }
        auto dev = measure_curve_on_face(e, TopoDS::Edge(generated.First()), result.face);
        if (!dev) {
            ADD_FAILURE() << "missing deviation";
            return m;
        }
        m.worst = std::max(m.worst, dev->distance);
        m.mean += dev->distance / loop.size();
    }
    GProp_GProps props;
    BRepGProp::SurfaceProperties(result.face, props, 1e-8);
    m.area = props.Mass();
    EXPECT_GT(m.area, 0);
    EXPECT_LE(m.worst, tolerance);
    auto support = Handle(Geom_BSplineSurface)::DownCast(BRep_Tool::Surface(result.face));
    std::cout << "graph edges=" << loop.size() << " degrees=" << support->UDegree() << ","
              << support->VDegree() << " area=" << m.area << " max=" << m.worst
              << " mean_edge_max=" << m.mean << " mean_mm=" << sampled_mean(loop, result)
              << " fits=" << stats.graphFits << " variation=" << curvature_variation(result.face)
              << " ms=" << ms << "\n";
    return m;
}
TEST(FillAccuracy, NativeInterpolatedBoundaryAndEquivalentTrims) {
    const gp_Pnt a(0, 0, 0), m(0, 100, 0), b(0, 70, 100), c(20, 0, 0);
    Handle(TColgp_HArray1OfPnt) points = new TColgp_HArray1OfPnt(1, 3);
    points->SetValue(1, a);
    points->SetValue(2, m);
    points->SetValue(3, b);
    GeomAPI_Interpolate interp(points, false, 1e-7);
    interp.Perform();
    ASSERT_TRUE(interp.IsDone());
    auto spline = interp.Curve();
    std::vector<TopoDS_Edge> loop{BRepBuilderAPI_MakeEdge(spline), BRepBuilderAPI_MakeEdge(b, c),
                                  BRepBuilderAPI_MakeEdge(c, a)};
    compare_plate_stages(loop, "native interpolated rail", 0);
    std::cout << "\n";
    const auto first = verify_graph(loop, 1e-7);
    auto mid = (spline->FirstParameter() + spline->LastParameter()) * .5;
    // Compose the same quadratic with phi(t)=(t+t*t)/2. This changes
    // both the representation degree and the parameter speed, not the rim.
    const gp_XYZ quadratic = (a.XYZ() + b.XYZ() - spline->Value(mid).XYZ() * 2) * 2;
    const gp_XYZ linear = b.XYZ() - a.XYZ() - quadratic;
    const std::array<gp_XYZ, 5> power{a.XYZ(), linear * .5, linear * .5 + quadratic * .25,
                                      quadratic * .5, quadratic * .25};
    TColgp_Array1OfPnt equivalent(1, 5);
    for (int i = 0; i <= 4; ++i) {
        gp_XYZ value;
        double weight = 1;
        for (int j = 0; j <= i; ++j) {
            value += power[j] * weight;
            if (j < i)
                weight *= static_cast<double>(i - j) / (4 - j);
        }
        equivalent(i + 1) = value;
    }
    auto reparameterized = loop;
    reparameterized.front() = BRepBuilderAPI_MakeEdge(new Geom_BezierCurve(equivalent));
    EXPECT_NEAR(verify_graph(reparameterized, 1e-7).area, first.area, .01);
    loop.front() = BRepBuilderAPI_MakeEdge(spline, spline->FirstParameter(), mid);
    loop.insert(loop.begin() + 1,
                BRepBuilderAPI_MakeEdge(spline, mid, spline->LastParameter()).Edge());
    std::reverse(loop.begin(), loop.end());
    for (auto& edge : loop)
        edge.Reverse();
    const auto split = verify_graph(loop, 1e-7);
    EXPECT_NEAR(first.area, split.area, 0.01);
    for (double factor : {.1, 10.}) {
        gp_Trsf scale, rotation, mirror, translation;
        scale.SetScale(a, factor);
        rotation.SetRotation(gp_Ax1(a, gp_Dir(1, 2, 3)), .83);
        mirror.SetMirror(gp_Ax2(a, gp_Dir(1, 1, 0)));
        translation.SetTranslation(gp_Vec(1e5, -4e5, 3e5));
        auto xform = translation * mirror * rotation * scale;
        std::vector<TopoDS_Edge> moved;
        for (const auto& edge : loop)
            moved.push_back(TopoDS::Edge(BRepBuilderAPI_Transform(edge, xform, true).Shape()));
        auto got = verify_graph(moved, 1e-6);
        EXPECT_NEAR(got.area / (factor * factor), first.area, .01);
    }
}

// The boundary generator has no dependency on the fitting code. Restrict a
// cubic terrain to arbitrary polygon chords using endpoint derivatives to
// obtain exact cubic Bezier spans. Vary aspect, concavity and distortion.
TEST(FillAccuracy, CurvedPolygonSweep) {
    for (int sides : {3, 4, 5, 6, 9})
        for (int family : {0, 1, 2}) {
            SCOPED_TRACE(::testing::Message() << "sides=" << sides << " family=" << family);
            auto lift = [&](gp_XY p) {
                const auto x = p.X(), y = p.Y();
                const double z = .4 * x * y + .12 * x * x + (family == 2 ? .005 * x * x * y : 0.);
                return gp_Pnt(x, y, z);
            };
            auto derivative = [&](gp_XY p, gp_XY d) {
                return gp_Vec(
                    d.X(), d.Y(),
                    (.4 * p.Y() + .24 * p.X()) * d.X() + .4 * p.X() * d.Y() +
                        (family == 2 ? .005 * (2 * p.X() * p.Y() * d.X() + p.X() * p.X() * d.Y())
                                     : 0.));
            };
            std::vector<gp_XY> polygon;
            for (int i = 0; i < sides; ++i) {
                const double theta = 2 * M_PI * i / sides + .13;
                const double r = family == 1 && i == 1 && sides > 3 ? .24 : 1.;
                polygon.emplace_back(r * 10 * std::cos(theta),
                                     r * (family == 2 ? .8 : 8) * std::sin(theta));
            }
            std::vector<TopoDS_Edge> loop;
            for (int i = 0; i < sides; ++i) {
                const auto p = polygon[i], q = polygon[(i + 1) % sides];
                TColgp_Array1OfPnt poles(1, 4);
                poles(1) = lift(p);
                poles(4) = lift(q);
                poles(2) = poles(1).Translated(derivative(p, q - p) / 3);
                poles(3) = poles(4).Translated(-derivative(q, q - p) / 3);
                loop.push_back(BRepBuilderAPI_MakeEdge(new Geom_BezierCurve(poles)));
            }
            verify_graph(loop, 1e-6);
        }
}
// Independent family: perturb the two interior poles in all three coordinates;
// no parent graph, shared height direction or known fitting degree is assumed.
TEST(FillAccuracy, IndependentWeightedSpatialBoundaries) {
    std::mt19937 random(908531);
    std::uniform_real_distribution<double> jitter(-1, 1);
    for (int n : {3, 4, 5, 7, 8}) {
        std::vector<gp_Pnt> vertices;
        for (int i = 0; i < n; ++i) {
            double angle = 2 * M_PI * i / n, r = 14 + 2 * jitter(random);
            vertices.emplace_back(r * std::cos(angle), r * std::sin(angle), 2 * jitter(random));
        }
        std::vector<TopoDS_Edge> loop;
        for (int i = 0; i < n; ++i) {
            auto a = vertices[i], b = vertices[(i + 1) % n];
            TColgp_Array1OfPnt p(1, 4);
            p(1) = a;
            p(4) = b;
            for (int j = 1; j <= 2; ++j) {
                // Draw in explicit order so compiler argument evaluation cannot
                // change the frozen spatial sample.
                const double dz = 1.8 * jitter(random);
                const double dy = jitter(random);
                const double dx = jitter(random);
                p(j + 1) = a.Translated(gp_Vec(a, b) * (j / 3.) + gp_Vec(dx, dy, dz));
            }
            TColStd_Array1OfReal w(1, 4);
            w.Init(1.);
            if (i % 2 == 0)
                w(2) = 1.12;
            loop.push_back(BRepBuilderAPI_MakeEdge(new Geom_BezierCurve(p, w)));
        }
        FillSearchStats stats;
        const auto start = Clock::now();
        double worst = 0, sum = 0;
        auto face = solve_fill_loop(loop, 1e-5, .01, true, [] {}, &stats);
        const auto ms = elapsed(start);
        for (const auto& e : loop) {
            ASSERT_EQ(face.history.Generated(e).Extent(), 1);
            auto dev = measure_curve_on_face(e, TopoDS::Edge(face.history.Generated(e).First()),
                                             face.face);
            ASSERT_TRUE(dev);
            worst = std::max(worst, dev->distance);
            sum += dev->distance;
        }
        EXPECT_LE(worst, .01);
        auto surf = Handle(Geom_BSplineSurface)::DownCast(BRep_Tool::Surface(face.face));
        ASSERT_FALSE(surf.IsNull());
        std::cout << "independent n=" << n << " max=" << worst << " mean_edge_max=" << sum / n
                  << " mean_mm=" << sampled_mean(loop, face) << " fits=" << stats.graphFits
                  << " plates=" << stats.plateBuilds << " ms=" << ms
                  << " poles=" << surf->NbUPoles() << "x" << surf->NbVPoles()
                  << " variation=" << curvature_variation(face.face) << "\n";
        if (n == 8) {
            FillSearchStats refined;
            const auto t = Clock::now();
            auto tighter = solve_fill_loop(loop, 1e-5, .002, true, [] {}, &refined);
            EXPECT_EQ(refined.plateBuilds, 2);
            double max = 0;
            for (const auto& edge : loop) {
                const auto dev = measure_curve_on_face(
                    edge, TopoDS::Edge(tighter.history.Generated(edge).First()), tighter.face);
                ASSERT_TRUE(dev);
                max = std::max(max, dev->distance);
            }
            EXPECT_LE(max, .002);
            std::cout << "tightened n=8 tol=.002 max=" << max
                      << " mean_mm=" << sampled_mean(loop, tighter)
                      << " plates=" << refined.plateBuilds
                      << " ms_including_remeasure=" << elapsed(t) << "\n";
        }
    }
}

TEST(FillAccuracy, PlaneTriangleAndMixedSaddleEdges) {
    const gp_Pnt a(0, 0, 0), b(12, 0, 0), c(5, 8, 4);
    auto line = [](const gp_Pnt& p, const gp_Pnt& q) {
        return BRepBuilderAPI_MakeEdge(p, q).Edge();
    };
    std::vector<TopoDS_Edge> rim{line(a, b), line(b, c), line(c, a)};
    auto planar = solve_fill_loop(rim, 1e-6, .001, true, [] {});
    EXPECT_EQ(BRepAdaptor_Surface(planar.face).GetType(), GeomAbs_Plane);
    for (int i = 1; i <= 2; ++i) {
        auto p = i == 1 ? b : c, q = i == 1 ? c : a;
        TColgp_Array1OfPnt poles(1, 3);
        poles(1) = p;
        poles(3) = q;
        // Quadratic Bezier middle control for the restriction z=x*y/10.
        poles(2) =
            gp_Pnt((p.X() + q.X()) / 2, (p.Y() + q.Y()) / 2, (p.X() * q.Y() + q.X() * p.Y()) / 20);
        rim[i] = BRepBuilderAPI_MakeEdge(new Geom_BezierCurve(poles));
    }
    verify_graph(rim, 1e-7);
}

TEST(FillAccuracy, EllipticalArcAndLineOnInclinedPlanes) {
    Handle(Geom_Ellipse) e = new Geom_Ellipse(gp_Ax2(gp_Pnt(0, 0, 0), gp_Dir(0, 0, 1)), 8, 3);
    gp_Pnt apex(0, -4, 3);
    std::vector<TopoDS_Edge> loop{BRepBuilderAPI_MakeEdge(e, 0, M_PI),
                                  BRepBuilderAPI_MakeEdge(e->Value(M_PI), apex),
                                  BRepBuilderAPI_MakeEdge(apex, e->Value(0))};
    auto solution = solve_fill_loop(loop, 1e-5, .01, true, [] {});
    for (const auto& edge : loop) {
        ASSERT_EQ(solution.history.Generated(edge).Extent(), 1);
        auto d = measure_curve_on_face(edge, TopoDS::Edge(solution.history.Generated(edge).First()),
                                       solution.face);
        ASSERT_TRUE(d);
        EXPECT_LE(d->distance, .01);
    }
}
TEST(FillAccuracy, RejectsCrossingTrim) {
    const std::vector<gp_Pnt> p{{0, 0, 0}, {5, 4, 0}, {0, 4, 0}, {5, 0, 0}};
    std::vector<TopoDS_Edge> loop;
    for (size_t i = 0; i < p.size(); ++i)
        loop.push_back(BRepBuilderAPI_MakeEdge(p[i], p[(i + 1) % p.size()]));
    EXPECT_THROW(solve_fill_loop(loop, 1e-5, .01, true, [] {}), std::invalid_argument);
}

TEST(FillAccuracy, ConstrainedGraphsRecoverMixedBoundaryJets) {
    // A cubic flange leaves its tangent plane with zero normal curvature.
    // Exact Bezier restrictions on oblique polygon sides are independent inputs.
    for (int sides : {3, 5, 7, 9})
        for (int order : {1, 2}) {
            std::vector<gp_Pnt> vertices{{-6, 0, 0}, {6, 0, 0}};
            for (int i = 1; i <= sides - 2; ++i) {
                const double theta = M_PI * i / (sides - 1);
                vertices.emplace_back(6 * std::cos(theta), 9 * std::sin(theta), 0);
            }
            std::vector<TopoDS_Edge> loop;
            for (int i = 0; i < sides; ++i) {
                const auto a = vertices[i], b = vertices[(i + 1) % sides];
                auto value = [](gp_Pnt p) {
                    p.SetZ(.012 * std::pow(p.Y(), 3));
                    return p;
                };
                auto deriv = [&](gp_Pnt p) {
                    return gp_Vec(b.X() - a.X(), b.Y() - a.Y(),
                                  .036 * p.Y() * p.Y() * (b.Y() - a.Y()));
                };
                TColgp_Array1OfPnt poles(1, 4);
                poles(1) = value(a);
                poles(2) = poles(1).Translated(deriv(a) / 3);
                poles(4) = value(b);
                poles(3) = poles(4).Translated(-deriv(b) / 3);
                loop.push_back(BRepBuilderAPI_MakeEdge(new Geom_BezierCurve(poles)));
            }
            auto plane = BRepBuilderAPI_MakeFace(gp_Pln(gp::XOY())).Face();
            double a, b;
            auto pc = BRep_Tool::CurveOnSurface(loop[0], plane, a, b);
            std::vector<SurfaceContact> contacts{{loop[0], plane, pc, order, "flange"}};
            FillSearchStats stats;
            const auto start = Clock::now();
            auto face = solve_fill_loop(loop, 1e-6, .001, true, [] {}, &stats, contacts);
            const auto solveMs = elapsed(start);
            SurfaceContactMetrics metrics;
            ASSERT_EQ(inspect_surface_contacts(face, contacts, [] {}, &metrics), "");
            ASSERT_GT(metrics.samples, 0u);
            double worst = 0;
            for (const auto& edge : loop) {
                const auto& outputs = face.history.Generated(edge);
                ASSERT_EQ(outputs.Extent(), 1);
                auto dev = measure_curve_on_face(edge, TopoDS::Edge(outputs.First()), face.face);
                ASSERT_TRUE(dev);
                worst = std::max(worst, dev->distance);
            }
            EXPECT_LT(worst, .001);
            EXPECT_TRUE(BRepCheck_Analyzer(face.face).IsValid());
            auto spline = Handle(Geom_BSplineSurface)::DownCast(BRep_Tool::Surface(face.face));
            ASSERT_FALSE(spline.IsNull());
            std::cout << "degrees=" << spline->UDegree() << "x" << spline->VDegree()
                      << " poles=" << spline->NbUPoles() << "x" << spline->NbVPoles()
                      << " spans=" << spline->NbUKnots() - 1 << "x" << spline->NbVKnots() - 1
                      << " flange sides=" << sides << " G" << order << " max_mm=" << worst
                      << " angle_rad=" << metrics.maxAngle
                      << " mean_rad=" << metrics.sumAngle / metrics.samples
                      << " curvature_per_mm=" << metrics.maxCurvature
                      << " mean_curvature=" << metrics.sumCurvature / metrics.samples
                      << " mean_mm=" << sampled_mean(loop, face)
                      << " variation=" << curvature_variation(face.face)
                      << " graph=" << stats.graphFits << " plate=" << stats.plateBuilds
                      << " ms=" << solveMs << "\n";
        }
}
TEST(FillAccuracy, MixedContactOnTrimmedAnalyticCarriers) {
    // Held-out oblique trims in cylindrical, conical, and spherical parameters.
    // The pcurves are also the independent reference for the second fundamental form.
    const gp_Ax3 axes(gp_Pnt(110, -40, 50), gp_Dir(1, 2, 3));
    for (const Handle(Geom_Surface) & surface : std::vector<Handle(Geom_Surface)>{
             new Geom_CylindricalSurface(axes, 15), new Geom_ConicalSurface(axes, .3, 15),
             new Geom_SphericalSurface(axes, 15),
             GeomConvert::SurfaceToBSplineSurface(new Geom_RectangularTrimmedSurface(
                 new Geom_SphericalSurface(axes, 15), -1, 1, -.6, .6))}) {
        double ua, ub, va, vb;
        surface->Bounds(ua, ub, va, vb);

        for (int n : {3, 5, 8}) {
            std::vector<TopoDS_Edge> loop;
            std::vector<SurfaceContact> contacts;
            double center = surface->IsUPeriodic() ? 0. : (ua + ub) / 2;
            auto support =
                BRepBuilderAPI_MakeFace(surface, center - 1, center + 1, -.6, .6, 1e-8).Face();
            auto point = [&](int i) {
                double t = 2 * M_PI * i / n;
                return gp_Pnt2d(center + .55 * std::cos(t), .34 * std::sin(t));
            };
            for (int i = 0; i < n; ++i) {
                auto pc = GCE2d_MakeSegment(point(i), point((i + 1) % n)).Value();
                auto edge = BRepBuilderAPI_MakeEdge(pc, surface).Edge();
                ASSERT_TRUE(BRepLib::BuildCurve3d(edge, 1e-9));
                loop.push_back(edge);
                if (i % 3 != 2)
                    contacts.push_back({edge, support, pc, i % 3 + 1, "rim-" + std::to_string(i)});
            }
            auto start = Clock::now();
            FillSearchStats stats;
            auto face = solve_fill_loop(loop, 1e-6, .0001, true, [] {}, &stats, contacts);
            const auto solveMs = elapsed(start);
            SurfaceContactMetrics metrics;
            ASSERT_EQ(inspect_surface_contacts(face, contacts, [] {}, &metrics), "");
            EXPECT_TRUE(BRepCheck_Analyzer(face.face).IsValid());
            if (n == 5) {
                std::stringstream stream;
                STEPControl_Writer writer;
                ASSERT_EQ(writer.Transfer(face.face, STEPControl_AsIs), IFSelect_RetDone);
                ASSERT_EQ(writer.WriteStream(stream), IFSelect_RetDone);
                STEPControl_Reader reader;
                ASSERT_EQ(reader.ReadStream("contact.step", stream), IFSelect_RetDone);
                ASSERT_EQ(reader.TransferRoots(), 1);
                auto faces = geometry_features::members(reader.OneShape(), TopAbs_FACE);
                ASSERT_EQ(faces.size(), 1u);
                auto restored = TopoDS::Face(faces[0]);
                ASSERT_TRUE(BRepCheck_Analyzer(restored).IsValid());
                auto geom = BRep_Tool::Surface(restored);
                for (const auto& c : contacts)
                    for (int j = 0; j <= 16; ++j) {
                        BRepAdaptor_Curve curve(c.edge);
                        double t = curve.FirstParameter() +
                                   (curve.LastParameter() - curve.FirstParameter()) * j / 16;
                        auto uv = c.pcurve->Value(t);
                        GeomLProp_SLProps ref(surface, uv.X(), uv.Y(), 2, Precision::Confusion());
                        GeomAPI_ProjectPointOnSurf projection(curve.Value(t), geom);
                        ASSERT_GT(projection.NbPoints(), 0);
                        double u, v;
                        projection.LowerDistanceParameters(u, v);
                        GeomLProp_SLProps got(geom, u, v, 2, Precision::Confusion());
                        EXPECT_LE(projection.LowerDistance(), 1e-6);
                        ASSERT_TRUE(got.IsCurvatureDefined());
                        EXPECT_LT(std::min(got.Normal().Angle(ref.Normal()),
                                           got.Normal().Angle(ref.Normal().Reversed())),
                                  1e-6);
                        EXPECT_NEAR(got.GaussianCurvature(), ref.GaussianCurvature(), 1e-8);
                        EXPECT_NEAR(std::abs(got.MeanCurvature()), std::abs(ref.MeanCurvature()),
                                    1e-7);
                    }
            }
            std::cout << "carrier " << surface->DynamicType()->Name() << " n=" << n
                      << " angle_rad=" << metrics.maxAngle
                      << " curvature_per_mm=" << metrics.maxCurvature << " ms=" << solveMs << "\n";
        }
    }
}
TEST(FillAccuracy, IndependentFlangeWithWeightedFreeEdges) {
    std::mt19937 random(79139);
    std::uniform_real_distribution<double> noise(-1, 1);
    auto plane = BRepBuilderAPI_MakeFace(gp_Pln(gp::XOY())).Face();
    for (int n : {4, 6, 8}) {
        std::vector<gp_Pnt> vertices{{-8, 0, 0}, {8, 0, 0}};
        for (int i = 1; i <= n - 2; ++i) {
            double t = M_PI * i / (n - 1);
            vertices.emplace_back(8 * std::cos(t), 8 * std::sin(t), 1.5 * noise(random));
        }
        std::vector<TopoDS_Edge> loop{BRepBuilderAPI_MakeEdge(vertices[0], vertices[1])};
        for (int i = 1; i < n; ++i) {
            gp_Pnt a = vertices[i], b = vertices[(i + 1) % n];
            TColgp_Array1OfPnt p(1, 4);
            p(1) = a;
            p(4) = b;
            for (int j = 1; j <= 2; ++j) {
                p(j + 1) = a.Translated(gp_Vec(a, b) * (j / 3.));
                p(j + 1).SetZ(p(j + 1).Z() + .55 * noise(random));
            }
            if (i == 1)
                p(2).SetZ(0);
            if (i == n - 1)
                p(3).SetZ(0);
            TColStd_Array1OfReal w(1, 4);
            w.Init(1.);
            w(2) = 1 + .12 * noise(random);
            loop.push_back(BRepBuilderAPI_MakeEdge(new Geom_BezierCurve(p, w)));
        }
        double a, b;
        auto pc = BRep_Tool::CurveOnSurface(loop[0], plane, a, b);
        std::vector<SurfaceContact> contacts{{loop[0], plane, pc, 1, "flange"}};
        FillSearchStats stats;
        auto start = Clock::now();
        FillBoundaryFace face;
        try {
            face = solve_fill_loop(loop, 1e-5, .01, true, [] {}, &stats, contacts);
        } catch (const std::invalid_argument& e) {
            // The held-out eight-sided flange may exceed the contact budget.
            // Future improvements may solve it; a generic failure or a silent
            // downgrade is a regression.
            ASSERT_EQ(n, 8) << e.what();
            const std::string msg = e.what();
            ASSERT_EQ(msg.find("SURFACE_FILL_CONTACT_RESIDUAL boundary=flange "), 0u) << msg;
            const auto pos = msg.find("angle_rad=");
            ASSERT_NE(pos, std::string::npos);
            EXPECT_GT(std::stod(msg.substr(pos + 10)), 1e-3);
            std::cout << "weighted flange n=" << n << " rejected " << msg
                      << " plate=" << stats.plateBuilds << " ms=" << elapsed(start) << "\n";
            continue;
        }
        const auto solveMs = elapsed(start);
        SurfaceContactMetrics metrics;
        EXPECT_TRUE(inspect_surface_contacts(face, contacts, [] {}, &metrics).empty());
        EXPECT_GT(stats.graphFits + stats.plateBuilds, 0);
        double maxPosition = 0;
        for (const auto& e : loop) {
            auto list = face.history.Generated(e);
            ASSERT_EQ(list.Extent(), 1);
            auto dev = measure_curve_on_face(e, TopoDS::Edge(list.First()), face.face);
            ASSERT_TRUE(dev);
            maxPosition = std::max(maxPosition, dev->distance);
        }
        EXPECT_LE(maxPosition, .01);
        std::cout << "weighted flange n=" << n << " max_mm=" << maxPosition
                  << " mean_mm=" << sampled_mean(loop, face)
                  << " variation=" << curvature_variation(face.face)
                  << " normal=" << metrics.maxAngle
                  << " mean_normal=" << metrics.sumAngle / metrics.samples
                  << " plate=" << stats.plateBuilds << " ms=" << solveMs << "\n";
    }
}
TEST(FillAccuracy, DifferentCurvedSupportsMeetAtAMixedOrderCorner) {
    // Three different bicubic polynomials. The bottom carrier differs by v^2
    // and the right carrier by (1-u)^3, giving exactly G1 and G2 respectively.
    for (double size : {1., 20., 200.}) {
        auto carrier = [&](int side) {
            TColgp_Array2OfPnt net(1, 4, 1, 4);
            for (int i = 0; i <= 3; ++i)
                for (int j = 0; j <= 3; ++j) {
                    const double u = i / 3., v = j / 3., v2 = j * (j - 1) / 6.;
                    double z = (.12 + .06 * u) * v2 + (j == 3 ? .14 : 0);
                    if (side == 1)
                        z += .45 * v2;
                    if (side == 2 && i == 0)
                        z += .25;
                    net(i + 1, j + 1) = gp_Pnt(12000 + size * u, -300 + size * v, 90 + size * z);
                }
            return Handle(Geom_Surface)(new Geom_BezierSurface(net));
        };
        auto target = carrier(0);
        const std::vector<gp_Pnt2d> vertices{{0, 0}, {1, 0}, {1, .7}, {.6, 1}, {0, .8}};
        std::vector<TopoDS_Edge> loop;
        std::vector<SurfaceContact> constraints;
        for (size_t i = 0; i < vertices.size(); ++i) {
            auto pc = GCE2d_MakeSegment(vertices[i], vertices[(i + 1) % vertices.size()]).Value();
            auto edge = BRepBuilderAPI_MakeEdge(pc, target).Edge();
            ASSERT_TRUE(BRepLib::BuildCurve3d(edge, 1e-9));
            loop.push_back(edge);
            if (i < 2) {
                auto support =
                    BRepBuilderAPI_MakeFace(carrier(i + 1), Precision::Confusion()).Face();
                constraints.push_back({edge, support, pc, int(i + 1), i ? "right" : "bottom"});
            }
        }
        const auto start = Clock::now();
        FillSearchStats stats;
        auto result = solve_fill_loop(loop, 1e-6, .001, true, [] {}, &stats, constraints);
        const double solveMs = elapsed(start);
        SurfaceContactMetrics metrics;
        EXPECT_EQ(inspect_surface_contacts(result, constraints, [] {}, &metrics), "");
        EXPECT_TRUE(BRepCheck_Analyzer(result.face).IsValid());
        EXPECT_LE(metrics.maxAngle, 1e-3);
        std::cout << "curved supports size=" << size << " mean_mm=" << sampled_mean(loop, result)
                  << " angle_rad=" << metrics.maxAngle
                  << " curvature_per_mm=" << metrics.maxCurvature << " fits=" << stats.graphFits
                  << " plate=" << stats.plateBuilds << " ms=" << solveMs << "\n";
        constraints.front().order = 2;
        try {
            inspect_surface_corners(loop, constraints);
            FAIL() << "the two carriers disagree on transverse curvature at their common corner";
        } catch (const std::invalid_argument& e) {
            EXPECT_NE(std::string(e.what()).find("SURFACE_FILL_CORNER_CONFLICT"),
                      std::string::npos);
        }
    }
}

TEST(FillAccuracy, TangentPlaneContactDoesNotCertifyCurvature) {
    // A cylindrical generator has identical position and tangent plane on its
    // tangent datum, but its transverse normal curvature differs by 1/R.
    const auto cylindrical =
        Handle(Geom_Surface)(new Geom_CylindricalSurface(gp_Ax3(gp::XOY()), 10));
    auto carrier = BRepBuilderAPI_MakeFace(cylindrical, -1, 1, 0, 10, 1e-7).Face();
    gp_Pnt p[] = {{10, 0, 0}, {10, 0, 10}, {10, 5, 5}};
    std::vector<TopoDS_Edge> loop;
    for (int i = 0; i < 3; ++i)
        loop.push_back(BRepBuilderAPI_MakeEdge(p[i], p[(i + 1) % 3]));
    FillBoundaryFace flat;
    ASSERT_TRUE(build_fill_boundary_face(loop, 1e-6, FillSupport::plane, [] {}, flat));
    auto pc = GCE2d_MakeSegment(gp_Pnt2d(0, 0), gp_Pnt2d(0, 10)).Value();
    SurfaceContact c{loop[0], carrier, pc, 1, "generator"};
    EXPECT_TRUE(inspect_surface_contacts(flat, {c}, [] {}).empty());
    c.order = 2;
    const auto error = inspect_surface_contacts(flat, {c}, [] {});
    EXPECT_NE(error.find("curvature_per_mm=0.1"), std::string::npos) << error;
}

}  // namespace
}  // namespace occccad::kernel
