#include <internal/shell_history.hpp>
#include <internal/immutable_prefix.hpp>
#include <BRepBuilderAPI_Copy.hxx>
#include <internal/occt_kernel.hpp>
#include <internal/mass_properties.hpp>
#include <internal/solid_material.hpp>
#include <internal/plane_partition.hpp>
#include <BRepAdaptor_Curve.hxx>
#include <Geom_BSplineCurve.hxx>
#include <TColgp_Array1OfPnt.hxx>
#include <TColStd_Array1OfReal.hxx>
#include <TColStd_Array1OfInteger.hxx>
#include <BRepAlgoAPI_Check.hxx>
#include <BRepAlgoAPI_Section.hxx>
#include <occccad/kernel/topology_naming.hpp>
#include <occccad/kernel/geometry_id.hpp>
#include <occccad/kernel/mesh_glb.hpp>

#include <gtest/gtest.h>
#include <atomic>

TEST(GeometryIncrementalHistory, PrefixAccountingSharesAndAccumulates) {
    using Prefix=occccad::kernel::detail::ImmutablePrefix<int>;
    std::shared_ptr<const Prefix> history;
    for(int i=0;i<1000;++i)history=Prefix::append(history,i,16);
    const auto accepted=history;
    history=Prefix::append(history,1000,32);
    EXPECT_EQ(history->previous,accepted);
    EXPECT_EQ(accepted->size,1000U);EXPECT_EQ(accepted->bytes,16000U);
    EXPECT_EQ(history->size,1001U);EXPECT_EQ(history->bytes,16032U);
    const auto flat=history->materialize();ASSERT_EQ(flat.size(),1001U);
    for(int i=0;i<1001;++i)EXPECT_EQ(flat[i],i);
}

#include <BRepPrimAPI_MakeBox.hxx>
#include <BRepFilletAPI_MakeFillet.hxx>
#include <BRepAlgoAPI_Common.hxx>
#include <BRepAlgoAPI_Cut.hxx>
#include <BRepAlgoAPI_Fuse.hxx>
#include <BRepAdaptor_Surface.hxx>
#include <BRepBuilderAPI_Transform.hxx>
#include <BRepCheck_Analyzer.hxx>
#include <BRepLib_CheckCurveOnSurface.hxx>
#include <BRepClass_FaceClassifier.hxx>
#include <BRepClass3d_SolidClassifier.hxx>
#include <BRepExtrema_DistShapeShape.hxx>
#include <BRepBuilderAPI_MakeVertex.hxx>
#include <BRepBuilderAPI_MakeEdge.hxx>
#include <BRepBuilderAPI_MakeFace.hxx>
#include <gp_Circ.hxx>
#include <BRepGProp.hxx>
#include <BRep_Tool.hxx>
#include <TopoDS.hxx>
#include <GProp_GProps.hxx>
#include <BRepPrimAPI_MakeCylinder.hxx>
#include <BRepPrimAPI_MakeSphere.hxx>
#include <TopoDS_Compound.hxx>
#include <TopExp.hxx>
#include <TopTools_IndexedMapOfShape.hxx>
#include <BRepTools.hxx>
#include <BRep_Builder.hxx>
#include <TopExp_Explorer.hxx>
#include <TopoDS_Shell.hxx>
#include <TopoDS_Solid.hxx>
#include <OSD_ThreadPool.hxx>
#include <OSD_Parallel.hxx>
#include <STEPControl_Reader.hxx>
#include <STEPConstruct_ExternRefs.hxx>
#include <StepBasic_ProductDefinition.hxx>
#include <StepData_StepModel.hxx>
#include <StepData_StepWriter.hxx>
#include <StepData_Protocol.hxx>

#include <algorithm>
#include <chrono>
#include <cmath>
#include <cstdlib>
#include <filesystem>
#include <fstream>
#include <stdexcept>
#include <sstream>
#include <set>
#include <vector>

namespace occccad::kernel {
namespace {

class TemporaryStepFile {
public:
    explicit TemporaryStepFile(const std::vector<uint8_t>& data)
        : path_(std::filesystem::temp_directory_path() /
                ("occccad-exchange-test-" +
                 std::to_string(std::chrono::steady_clock::now().time_since_epoch().count()) +
                 ".step")) {
        std::ofstream output(path_, std::ios::binary);
        output.write(reinterpret_cast<const char*>(data.data()),
                     static_cast<std::streamsize>(data.size()));
        if (!output)
            throw std::runtime_error("cannot write STEP test fixture");
    }

    ~TemporaryStepFile() { std::filesystem::remove(path_); }
    const std::filesystem::path& path() const { return path_; }

private:
    std::filesystem::path path_;
};

TEST(GeometryExchange, VisualV2LocatorsMatchExactTopology) {
    OcctKernel kernel;
    const auto id=kernel.createRectangularPad({0,0,100,60,40,"XY"});
    const auto& topology=kernel.getTopology(id);
    const auto mesh=kernel.tessellate(id);
    ASSERT_EQ(mesh.triangles.size(),mesh.face_ids.size());
    for(size_t i=0;i<mesh.triangles.size();++i){
        const auto local=mesh.face_ids[i];ASSERT_GT(local,0U);ASSERT_LE(local,topology.faces.size());
        const auto& face=topology.faces[local-1];EXPECT_EQ(face.local_id,local);
        for(const auto index:{mesh.triangles[i].v0,mesh.triangles[i].v1,mesh.triangles[i].v2}){
            const auto& p=mesh.vertices[index];
            EXPECT_GE(p.x,face.bbox.min.x-1e-6);EXPECT_LE(p.x,face.bbox.max.x+1e-6);
            EXPECT_GE(p.y,face.bbox.min.y-1e-6);EXPECT_LE(p.y,face.bbox.max.y+1e-6);
            EXPECT_GE(p.z,face.bbox.min.z-1e-6);EXPECT_LE(p.z,face.bbox.max.z+1e-6);
        }
    }
    for(const auto& e:mesh.edges){ASSERT_GT(e.local_id,0U);ASSERT_LE(e.local_id,topology.edges.size());EXPECT_EQ(topology.edges[e.local_id-1].local_id,e.local_id);}
    for(const auto& p:mesh.topology_vertices){ASSERT_GT(p.local_id,0U);ASSERT_LE(p.local_id,topology.vertices.size());EXPECT_EQ(topology.vertices[p.local_id-1].point.x,p.point.x);}
    EXPECT_FALSE(make_glb(mesh).empty());
    auto invalid=mesh;invalid.face_ids[0]=0;EXPECT_THROW((void)make_glb(invalid),std::invalid_argument);
}

TEST(GeometryExchange, CurvedVisualSnapshotUsesEveryAdjacentMeshBoundary) {
    std::vector<TopoDS_Shape> shapes;
    shapes.push_back(BRepPrimAPI_MakeCylinder(10,20).Shape());
    shapes.push_back(BRepPrimAPI_MakeSphere(10).Shape());
    shapes.push_back(BRepAlgoAPI_Common(BRepPrimAPI_MakeSphere(12).Shape(), BRepPrimAPI_MakeBox(gp_Pnt(-9,-9,-9),gp_Pnt(9,9,9)).Shape()).Shape());
    const auto box = BRepPrimAPI_MakeBox(20,30,40).Shape();
    BRepFilletAPI_MakeFillet fillet(box);
    TopTools_IndexedMapOfShape boxEdges; TopExp::MapShapes(box,TopAbs_EDGE,boxEdges);
    for(int i=1;i<=boxEdges.Extent();++i) fillet.Add(3,TopoDS::Edge(boxEdges(i)));
    fillet.Build(); ASSERT_TRUE(fillet.IsDone()); shapes.push_back(fillet.Shape());
    BRep_Builder builder;
    TopoDS_Compound child, parent; builder.MakeCompound(child); builder.MakeCompound(parent);
    gp_Trsf rotation, translation;
    rotation.SetRotation(gp_Ax1(gp_Pnt(0,0,0),gp_Dir(1,2,3)),0.73);
    translation.SetTranslation(gp_Vec(43,-17,29));
    builder.Add(child, shapes.front().Moved(TopLoc_Location(rotation)));
    builder.Add(parent, child.Moved(TopLoc_Location(translation)));
    shapes.push_back(parent);
    TopoDS_Compound withWire; builder.MakeCompound(withWire);
    builder.Add(withWire, shapes.front());
    builder.Add(withWire, BRepBuilderAPI_MakeEdge(gp_Circ(gp_Ax2(gp_Pnt(0,0,30),gp_Dir(0,0,1)),7)).Edge());
    shapes.push_back(withWire);
    constexpr double deflection = 0.04;
    auto dist=[](const Vec3& a,const Vec3& b){return std::hypot(a.x-b.x,a.y-b.y,a.z-b.z);};
    for(size_t fixture=0;fixture<shapes.size();++fixture) {
        SCOPED_TRACE(fixture);
        std::ostringstream out; BRepTools::Write(shapes[fixture],out);
        const auto data=out.str(); OcctKernel kernel;
        const auto id=kernel.loadBrepr({data.begin(),data.end()});
        const auto original=kernel.serializeBrepr(id);
        const auto& topology=kernel.getTopology(id);
        for(const auto& edge:topology.edges) EXPECT_TRUE(edge.render_points.empty());
        const auto serial=kernel.tessellate(id,deflection,0.2,false);
        const auto parallel=kernel.tessellate(id,deflection,0.2,true);
        EXPECT_EQ(make_glb(serial),make_glb(parallel));
        EXPECT_EQ(kernel.serializeBrepr(id),original);
        EXPECT_EQ(serial.normals.size(),serial.vertices.size());
        TopTools_IndexedMapOfShape faces, edges;
        TopExp::MapShapes(shapes[fixture],TopAbs_FACE,faces); TopExp::MapShapes(shapes[fixture],TopAbs_EDGE,edges);
        std::vector<std::set<std::pair<uint32_t,uint32_t>>> segments(faces.Extent()+1);
        std::vector<size_t> counts(faces.Extent()+1);
        double signedVolume=0;
        for(size_t i=0;i<serial.triangles.size();++i) {
            const auto f=serial.face_ids[i]; ASSERT_LE(f,faces.Extent()); ++counts[f];
            const auto t=serial.triangles[i];
            for(auto pair : {std::pair{t.v0,t.v1},std::pair{t.v1,t.v2},std::pair{t.v2,t.v0}}) segments[f].insert(std::minmax(pair.first,pair.second));
            // Independent accuracy check against the exact trimmed face.
            const auto &a=serial.vertices[t.v0], &b=serial.vertices[t.v1], &c=serial.vertices[t.v2];
            signedVolume += (a.x*(b.y*c.z-b.z*c.y)+a.y*(b.z*c.x-b.x*c.z)+a.z*(b.x*c.y-b.y*c.x))/6;
            const gp_Pnt center((a.x+b.x+c.x)/3,(a.y+b.y+c.y)/3,(a.z+b.z+c.z)/3);
            // Bound test time while sampling every face and both small/large meshes.
            if(counts[f] <= 3 || i % 29 == 0) {
                BRepExtrema_DistShapeShape error(BRepBuilderAPI_MakeVertex(center).Shape(),faces(f));
                ASSERT_TRUE(error.IsDone()); EXPECT_LE(error.Value(),deflection);
            }
        }
        EXPECT_NEAR(signedVolume,kernel.getVolume(id),kernel.getVolume(id)*.02);
        for(int i=1;i<=faces.Extent();++i) EXPECT_GT(counts[i],0U);
        size_t drawable=0;
        for(int i=1;i<=edges.Extent();++i) if(!BRep_Tool::Degenerated(TopoDS::Edge(edges(i)))) ++drawable;
        EXPECT_EQ(serial.edges.size(),drawable);
        for(const auto& line:serial.edges) {
            ASSERT_LE(line.local_id,edges.Extent());
            const auto edge=edges(line.local_id);
            for(int f=1;f<=faces.Extent();++f) {
                bool adjacent=false;
                for(TopExp_Explorer it(faces(f),TopAbs_EDGE);it.More();it.Next()) adjacent |= it.Current().IsSame(edge);
                if(!adjacent) continue;
                for(size_t n=1;n<line.points.size();++n) {
                    bool found=false;
                    for(const auto& [a,b]:segments[f]) {
                        found |= (dist(serial.vertices[a],line.points[n-1])<1e-6 && dist(serial.vertices[b],line.points[n])<1e-6)
                              || (dist(serial.vertices[b],line.points[n-1])<1e-6 && dist(serial.vertices[a],line.points[n])<1e-6);
                    }
                    EXPECT_TRUE(found) << "edge=" << line.local_id << " face=" << f << " segment=" << n;
                }
            }
        }
        if(fixture==0) if(const char* path=std::getenv("OCCCCAD_TEST_CURVED_GLB")) {
            const auto bytes=make_glb(serial); std::ofstream file(path,std::ios::binary);
            file.write(reinterpret_cast<const char*>(bytes.data()),bytes.size());
        }
    }
}

TEST(GeometryExchange, RecognizesImportedCoaxialLandsWithAndWithoutTopologyCache) {
    const auto blank = BRepPrimAPI_MakeCylinder(12., 20.).Shape();
    const auto through = BRepPrimAPI_MakeCylinder(3., 21.).Shape();
    const auto counter = BRepPrimAPI_MakeCylinder(6., 8.).Shape();
    const auto shape = BRepAlgoAPI_Cut(BRepAlgoAPI_Cut(blank, through).Shape(), counter).Shape();
    OcctKernel kernel;
    std::ostringstream stream;
    BRepTools::Write(shape, stream);
    const auto bytes = stream.str();
    TemporaryStepFile step(kernel.serializeStep(kernel.loadBrepr({bytes.begin(), bytes.end()})));
    for (const bool warm : {true, false}) {
        OcctKernel reader;
        const auto id = reader.loadStepRoot(step.path().string(), 1U);
        if (warm)
            (void)reader.getTopology(id);
        int shafts = 0, bores = 0;
        for (uint64_t i = 1; i <= reader.getTopologySummary(id).face_count; ++i) {
            const auto& f = reader.getTopologyProperties(id, "FACE", i).faces.at(0);
            if (f.recognized_kind == "BORE") {
                ++bores;
                ASSERT_EQ(f.coaxial_faces.size(), 1U);
                const auto peer = f.coaxial_faces.front();
                EXPECT_NE(peer, i);
                EXPECT_EQ(reader.getTopologyProperties(id, "FACE", peer).faces.at(0).coaxial_faces,
                          std::vector<uint64_t>{i});
            }
            if (f.recognized_kind == "SHAFT") {
                ++shafts;
                EXPECT_TRUE(f.coaxial_faces.empty());
            }
        }
        EXPECT_EQ(bores, 2);
        EXPECT_EQ(shafts, 1);
    }
}

TEST(GeometryExchange, RecognizesImportedFilletByItsTangentNeighbors) {
    const auto box = BRepPrimAPI_MakeBox(20, 30, 40).Shape();
    BRepFilletAPI_MakeFillet fillet(box);
    TopExp_Explorer edge(box, TopAbs_EDGE);
    fillet.Add(3, TopoDS::Edge(edge.Current()));
    fillet.Build();
    ASSERT_TRUE(fillet.IsDone());
    std::ostringstream stream;
    BRepTools::Write(fillet.Shape(), stream);
    const auto bytes = stream.str();
    OcctKernel kernel;
    TemporaryStepFile step(kernel.serializeStep(kernel.loadBrepr({bytes.begin(), bytes.end()})));
    const auto id = kernel.loadStepRoot(step.path().string(), 1U);
    int candidates = 0;
    for (const auto& face : kernel.getTopology(id).faces) {
        const auto& f = kernel.getTopologyProperties(id, "FACE", face.local_id).faces.at(0);
        if (f.recognized_kind == "FILLET_CANDIDATE") {
            ++candidates;
            EXPECT_EQ(f.tangent_faces.size(), 2U);
            EXPECT_TRUE(f.coaxial_faces.empty());
        }
    }
    EXPECT_EQ(candidates, 1);
}

TEST(GeometryExchange, VisualSnapshotRejectsUnmeshedFace) {
    const auto face=BRepBuilderAPI_MakeFace(gp_Pln(gp_Pnt(0,0,0),gp_Dir(0,0,1))).Face();
    std::ostringstream stream; BRepTools::Write(face,stream); const auto data=stream.str();
    OcctKernel kernel; const auto id=kernel.loadBrepr({data.begin(),data.end()});
    EXPECT_THROW((void)kernel.tessellate(id),std::runtime_error);
}

TEST(GeometryExchange, RectanglePadProducesSelectableTopologyAndRoundTrips) {
    OcctKernel kernel;
    const auto id = kernel.createRectangularPad({0.0, 0.0, 100.0, 60.0, 40.0, "XY"});
    const auto topology = kernel.getTopology(id);
    const auto mesh = kernel.tessellate(id);

    EXPECT_EQ(topology.faces.size(), 6U);
    EXPECT_EQ(topology.edges.size(), 12U);
    EXPECT_EQ(topology.vertices.size(), 8U);
    ASSERT_FALSE(topology.faces.empty());
    ASSERT_FALSE(topology.edges.empty());
    EXPECT_FALSE(topology.faces.front().properties.empty());
    EXPECT_FALSE(topology.edges.front().properties.empty());
    EXPECT_EQ(mesh.edges.size(), 12U);
    EXPECT_EQ(mesh.topology_vertices.size(), 8U);

    TemporaryStepFile step(kernel.serializeStep(id));
    ASSERT_EQ(kernel.inspectStepRootCount(step.path().string()), 1U);
    const auto imported = kernel.loadStepRoot(step.path().string(), 1U);
    const auto brep = kernel.serializeBrepr(imported);
    const auto brep_round_trip = kernel.loadBrepr(brep);
    EXPECT_FALSE(brep.empty());
    EXPECT_NEAR(kernel.getVolume(imported), kernel.getVolume(id), 1e-6);
    EXPECT_NEAR(kernel.getVolume(brep_round_trip), kernel.getVolume(id), 1e-6);
}

TEST(GeometryExchange, ReusesTopologyAnalysisForEveryElementOfTheSameBody) {
    OcctKernel kernel;
    const auto id = kernel.createRectangularPad({0.0, 0.0, 20.0, 10.0, 5.0, "XY"});

    const auto& first = kernel.getTopology(id);
    const auto& second = kernel.getTopology(id);

    EXPECT_EQ(&first, &second);
    EXPECT_EQ(first.faces.size(), 6U);
    bool hit=false;const auto& selected=kernel.getTopologyProperties(id,"FACE",4,&hit);
    EXPECT_TRUE(hit);ASSERT_EQ(selected.faces.size(),1U);EXPECT_EQ(selected.faces.front().local_id,4U);
    EXPECT_TRUE(selected.edges.empty());EXPECT_TRUE(selected.vertices.empty());
}

TEST(GeometryExchange, ProfilePadSupportsCircularOuterLoopAndHole) {
    OcctKernel kernel;
    ProfileCurveSpec outer;
    outer.entity_id = "outer";
    outer.kind = "CIRCLE";
    outer.center = {0.0, 0.0};
    outer.radius = 20.0;
    ProfileCurveSpec hole;
    hole.entity_id = "hole";
    hole.kind = "CIRCLE";
    hole.reversed = true;
    hole.center = {0.0, 0.0};
    hole.radius = 8.0;
    ProfileRegionSpec region;
    region.id = "annulus";
    region.outer = {"outer-loop", {outer}};
    region.holes = {{"hole-loop", {hole}}};

    ProfilePadSpec pad;
    pad.regions = {region};
    pad.pad_length = 12.0;
    pad.plane = "XY";
    const auto evaluation = kernel.evaluateProfilePadsWithHistory({pad});
    const auto id = evaluation.geometry_id;

    EXPECT_NEAR(kernel.getVolume(id), 3.14159265358979323846 * (400.0 - 64.0) * 12.0, 1.0e-5);
    EXPECT_GT(kernel.getTopology(id).solid_count, 0U);
    ASSERT_EQ(evaluation.feature_results.size(), 1U);
    const auto& feature = evaluation.feature_results.front();
    EXPECT_TRUE(feature.topology_history_complete);
    EXPECT_EQ(feature.semantic_outputs.size(), kernel.getTopology(id).face_count +
                                                   kernel.getTopology(id).edge_count +
                                                   kernel.getTopology(id).vertex_count);
    EXPECT_TRUE(std::any_of(feature.semantic_outputs.begin(), feature.semantic_outputs.end(),
                            [](const auto& output) {
                                return output.topology_type == PersistentTopologyType::vertex &&
                                       output.evidence.endpoint_role.find("CAP_VERTEX") !=
                                           std::string::npos;
                            }));
}

TEST(GeometryExchange, ProfilePadBuildsExactRotatedEllipseAndSignedEllipticalArc) {
    OcctKernel kernel;
    ProfileCurveSpec ellipse;
    ellipse.entity_id="ellipse"; ellipse.kind="ELLIPSE";
    ellipse.center={23,-11};ellipse.major_radius=12;ellipse.minor_radius=4;ellipse.rotation=0.7;
    ProfileRegionSpec region;region.id="ellipse-region";region.outer={"ellipse-loop",{ellipse}};
    ProfilePadSpec pad;pad.regions={region};pad.pad_length=7;pad.plane="XY";
    const auto id=kernel.evaluateProfilePads({pad});
    EXPECT_NEAR(kernel.getVolume(id),3.14159265358979323846*12*4*7,1e-5);
    EXPECT_EQ(kernel.getTopology(id).solid_count,1U);
    for (const double sweep : {3.14159265358979323846,-3.14159265358979323846}) {
        ellipse.kind="ELLIPTICAL_ARC";ellipse.start_angle=0;ellipse.end_angle=sweep;
        ProfileCurveSpec diameter;diameter.entity_id="diameter";diameter.kind="LINE";
        const double dx=12*std::cos(0.7),dy=12*std::sin(0.7);
        diameter.start={23-dx,-11-dy};diameter.end={23+dx,-11+dy};
        region.outer={"half-loop",{ellipse,diameter}};pad.regions={region};
        const auto half=kernel.evaluateProfilePads({pad});
        EXPECT_NEAR(kernel.getVolume(half),0.5*3.14159265358979323846*12*4*7,1e-5);
        EXPECT_EQ(kernel.getTopology(half).solid_count,1U);
    }
}

TEST(GeometryExchange, ProfilePadSignedArcDoesNotUseComplementaryInterval) {
    OcctKernel kernel;
    ProfileCurveSpec arc;arc.entity_id="quarter";arc.kind="ARC";arc.radius=10;
    arc.start_angle=0;arc.end_angle=-3.14159265358979323846/2;
    ProfileCurveSpec chord;chord.entity_id="chord";chord.kind="LINE";chord.start={0,-10};chord.end={10,0};
    ProfileRegionSpec region;region.id="segment";region.outer={"segment-loop",{arc,chord}};
    ProfilePadSpec pad;pad.regions={region};pad.pad_length=3;pad.plane="XY";
    const auto id=kernel.evaluateProfilePads({pad});
    EXPECT_NEAR(kernel.getVolume(id),(3.14159265358979323846/4-0.5)*100*3,1e-5);
}

TEST(GeometryExchange, NamingRejectsProfileEdgesBelowPolicyTolerance) {
    OcctKernel kernel;
    ProfilePadSpec pad;
    pad.feature_id = "short-edge-pad";
    pad.body_id = "body-main";
    pad.profile_feature_id = "short-edge-sketch";
    ProfileRegionSpec region;
    region.id = "short";
    region.outer.id = "short-outer";
    const std::vector<Vec2> points{{0, 0}, {0.00001, 0}, {0.00001, 10}, {0, 10}};
    for (std::size_t index = 0; index < points.size(); ++index) {
        ProfileCurveSpec line;
        line.entity_id = "short-edge-" + std::to_string(index);
        line.kind = "LINE";
        line.start = points[index];
        line.end = points[(index + 1) % points.size()];
        region.outer.curves.push_back(line);
    }
    pad.regions = {region};
    pad.pad_length = 5;
    pad.body_operation = "NEW_BODY";

    try {
        (void)kernel.evaluateProfilePadsWithHistory({pad});
        FAIL() << "profile edge below naming tolerance must be rejected";
    } catch (const std::invalid_argument& error) {
        EXPECT_NE(std::string(error.what()).find("DEGENERATE_PROFILE_EDGE"), std::string::npos);
    }
}

TEST(GeometryExchange, ProfilePadKeepsArcAnglesInTheSketchPlane) {
    OcctKernel kernel;
    ProfileCurveSpec arc;
    arc.entity_id = "arc";
    arc.kind = "ARC";
    arc.center = {0.0, 0.0};
    arc.radius = 10.0;
    arc.start_angle = 0.0;
    arc.end_angle = 3.14159265358979323846;
    ProfileCurveSpec diameter;
    diameter.entity_id = "diameter";
    diameter.kind = "LINE";
    diameter.start = {-10.0, 0.0};
    diameter.end = {10.0, 0.0};
    ProfileRegionSpec region;
    region.id = "semicircle";
    region.outer = {"semicircle-loop", {arc, diameter}};

    ProfilePadSpec pad;
    pad.regions = {region};
    pad.pad_length = 7.0;
    pad.plane = "XZ";
    const auto id = kernel.evaluateProfilePads({pad});

    EXPECT_NEAR(kernel.getVolume(id), 0.5 * 3.14159265358979323846 * 100.0 * 7.0, 1.0e-5);
}

TEST(GeometryExchange, ProfilePadBuildsClosedSplineWire) {
    OcctKernel kernel;
    ProfileCurveSpec spline;
    spline.entity_id = "spline";
    spline.kind = "SPLINE";
    spline.control_points = {{0.0, 0.0}, {20.0, 0.0}, {20.0, 20.0}, {0.0, 20.0}};
    spline.degree = 3;
    spline.closed = true;
    ProfileRegionSpec region;
    region.id = "spline-region";
    region.outer = {"spline-loop", {spline}};

    ProfilePadSpec pad;
    pad.regions = {region};
    pad.pad_length = 5.0;
    pad.plane = "YZ";
    const auto id = kernel.evaluateProfilePads({pad});

    EXPECT_GT(kernel.getVolume(id), 0.0);
    EXPECT_GT(kernel.getTopology(id).solid_count, 0U);
}

ProfileRegionSpec rectangular_region(const std::string& id, double x0, double y0, double x1,
                                     double y1) {
    ProfileRegionSpec region;
    region.id = id;
    region.outer.id = id + "-outer";
    const std::vector<Vec2> points{{x0, y0}, {x1, y0}, {x1, y1}, {x0, y1}};
    for (std::size_t index = 0; index < points.size(); ++index) {
        ProfileCurveSpec line;
        line.entity_id = id + "-edge-" + std::to_string(index);
        line.kind = "LINE";
        line.start = points[index];
        line.end = points[(index + 1) % points.size()];
        region.outer.curves.push_back(line);
    }
    return region;
}

Vec3 face_vector(const FaceInfo& face, const std::string& name) {
    for (const auto& property : face.properties)
        if (property.name == name)
            return property.vector_value;
    throw std::runtime_error("missing face vector: " + name);
}

TEST(GeometryExchange, OutwardFaceFramesDrivePocketAndPadOnEveryBoxFace) {
    OcctKernel kernel;
    ProfilePadSpec base;
    base.feature_id = "base";
    base.body_id = "body";
    base.profile_feature_id = "base-sketch";
    base.regions = {rectangular_region("base-region", 0, 0, 20, 20)};
    base.pad_length = 20;
    base.body_operation = "NEW_BODY";
    for (const bool reversed : {false, true}) {
        base.reversed = reversed;
        const auto evaluated = kernel.evaluateProfilePadsWithHistory({base});
        const auto topology = kernel.getTopology(evaluated.geometry_id);
        ASSERT_EQ(topology.faces.size(), 6U);
        for (const auto& face : topology.faces) {
            const auto normal = face_vector(face, "normal");
            const auto u = face_vector(face, "xDirection");
            const auto v = face_vector(face, "yDirection");
            const Vec3 center{(face.bbox.min.x + face.bbox.max.x) / 2,
                              (face.bbox.min.y + face.bbox.max.y) / 2,
                              (face.bbox.min.z + face.bbox.max.z) / 2};
            EXPECT_NEAR((center.x - 10) * normal.x + (center.y - 10) * normal.y +
                        (center.z - (reversed ? -10 : 10)) * normal.z, 10, 1e-7);
            EXPECT_NEAR(u.y * v.z - u.z * v.y, normal.x, 1e-9);
            EXPECT_NEAR(u.z * v.x - u.x * v.z, normal.y, 1e-9);
            EXPECT_NEAR(u.x * v.y - u.y * v.x, normal.z, 1e-9);
            bool found = false;
            for (const auto& output : evaluated.feature_results.back().semantic_outputs) {
                if (output.topology_type != PersistentTopologyType::face || output.local_id != face.local_id) continue;
                found = true;
                EXPECT_NEAR(output.evidence.direction.x, normal.x, 1e-9);
                EXPECT_NEAR(output.evidence.direction.y, normal.y, 1e-9);
                EXPECT_NEAR(output.evidence.direction.z, normal.z, 1e-9);
            }
            EXPECT_TRUE(found);
            for (const bool pocket : {false, true}) {
                ProfilePadSpec feature;
                feature.feature_id = "on-face";
                feature.body_id = "body";
                feature.input_feature_id = "base";
                feature.profile_feature_id = "face-sketch";
                feature.regions = {rectangular_region("face-region", -1, -1, 1, 1)};
                feature.plane_origin = center;
                feature.plane_normal = normal;
                feature.plane_u_direction = u;
                feature.pad_length = 2;
                feature.body_operation = pocket ? "REMOVE" : "ADD";
                feature.reversed = pocket;
                const auto result = kernel.evaluateProfilePadsWithHistory({base, feature});
                EXPECT_NEAR(kernel.getVolume(result.geometry_id), 8000 + (pocket ? -8 : 8), 1e-6);
                // The cavity floor at depth 2 must still point out of material
                // and into the removed volume, not away from the part center.
                if (pocket) {
                    const Vec3 floor{center.x - 2 * normal.x, center.y - 2 * normal.y, center.z - 2 * normal.z};
                    bool found_floor = false;
                    for (const auto& cut_face : kernel.getTopology(result.geometry_id).faces) {
                        const Vec3 c{(cut_face.bbox.min.x + cut_face.bbox.max.x) / 2,
                                     (cut_face.bbox.min.y + cut_face.bbox.max.y) / 2,
                                     (cut_face.bbox.min.z + cut_face.bbox.max.z) / 2};
                        if (std::abs(c.x-floor.x)+std::abs(c.y-floor.y)+std::abs(c.z-floor.z)>1e-6) continue;
                        found_floor = true;
                        const auto n = face_vector(cut_face, "normal");
                        EXPECT_NEAR(n.x*normal.x+n.y*normal.y+n.z*normal.z, 1, 1e-9);
                        bool found_evidence = false;
                        for (const auto& output : result.feature_results.back().semantic_outputs) {
                            if (output.topology_type != PersistentTopologyType::face ||
                                output.local_id != cut_face.local_id) continue;
                            found_evidence = true;
                            const auto& direction = output.evidence.direction;
                            EXPECT_NEAR(direction.x*n.x + direction.y*n.y + direction.z*n.z, 1, 1e-9);
                        }
                        EXPECT_TRUE(found_evidence);
                    }
                    EXPECT_TRUE(found_floor);
                }
            }
        }
    }
}

std::size_t faces_on_z(const TopologyInfo& topology, const double z) {
    return static_cast<std::size_t>(
        std::count_if(topology.faces.begin(), topology.faces.end(), [z](const FaceInfo& face) {
            return std::abs(face.bbox.min.z - z) < 1.0e-6 && std::abs(face.bbox.max.z - z) < 1.0e-6;
        }));
}

std::size_t faces_on_y(const TopologyInfo& topology, const double y) {
    return static_cast<std::size_t>(
        std::count_if(topology.faces.begin(), topology.faces.end(), [y](const FaceInfo& face) {
            return std::abs(face.bbox.min.y - y) < 1.0e-6 && std::abs(face.bbox.max.y - y) < 1.0e-6;
        }));
}

TEST(GeometryExchange, NamingFixtureExtrudeLengthChangesGeometryButKeepsDomainIdentity) {
    OcctKernel kernel;
    ProfilePadSpec twenty;
    twenty.feature_id = "extrude-1";
    twenty.body_id = "body-main";
    twenty.profile_feature_id = "sketch-1";
    twenty.regions = {rectangular_region("region-1", 0, 0, 20, 10)};
    twenty.pad_length = 20;
    twenty.body_operation = "NEW_BODY";
    ProfilePadSpec forty = twenty;
    forty.pad_length = 40;

    const auto twenty_id = kernel.evaluateProfilePads({twenty});
    const auto forty_id = kernel.evaluateProfilePads({forty});

    EXPECT_NE(twenty_id, forty_id);
    EXPECT_NEAR(kernel.getBoundingBox(twenty_id).max.z, 20.0, 1.0e-6);
    EXPECT_NEAR(kernel.getBoundingBox(forty_id).max.z, 40.0, 1.0e-6);
    EXPECT_EQ(twenty.feature_id, forty.feature_id);
    EXPECT_EQ(twenty.profile_feature_id, forty.profile_feature_id);
    EXPECT_EQ(faces_on_z(kernel.getTopology(twenty_id), 20.0), 1U);
    EXPECT_EQ(faces_on_z(kernel.getTopology(forty_id), 40.0), 1U);
}

TEST(GeometryExchange, TopologyHistoryKeepsExtrudeSemanticOutputsAcrossLengthEdit) {
    OcctKernel kernel;
    ProfilePadSpec twenty;
    twenty.feature_id = "extrude-1";
    twenty.body_id = "body-main";
    twenty.profile_feature_id = "sketch-1";
    twenty.regions = {rectangular_region("region-1", 0, 0, 20, 10)};
    twenty.pad_length = 20;
    twenty.body_operation = "NEW_BODY";
    auto forty = twenty;
    forty.pad_length = 40;

    const auto first = kernel.evaluateProfilePadsWithHistory({twenty});
    const auto second = kernel.evaluateProfilePadsWithHistory({forty});
    const auto repeated = kernel.evaluateProfilePadsWithHistory({twenty});
    ASSERT_EQ(first.feature_results.size(), 1U);
    ASSERT_EQ(second.feature_results.size(), 1U);
    const auto slots = [](const FeatureResult& feature) {
        std::vector<std::string> result;
        for (const auto& output : feature.semantic_outputs)
            result.push_back(output.semantic_ref.output_slot);
        std::sort(result.begin(), result.end());
        return result;
    };
    EXPECT_EQ(slots(first.feature_results.front()), slots(second.feature_results.front()));
    EXPECT_EQ(first.geometry_id, repeated.geometry_id);
    EXPECT_EQ(slots(first.feature_results.front()), slots(repeated.feature_results.front()));
    EXPECT_EQ(first.feature_results.front().topology_history.evidence_digest,
              repeated.feature_results.front().topology_history.evidence_digest);
    const auto& first_feature = first.feature_results.front();
    const auto& first_topology = kernel.getTopology(first.geometry_id);
    EXPECT_EQ(first_feature.semantic_outputs.size(), 26U);
    EXPECT_EQ(std::count_if(first_feature.semantic_outputs.begin(),
                            first_feature.semantic_outputs.end(), [](const auto& output) {
                                return output.topology_type == PersistentTopologyType::face;
                            }),
              6);
    EXPECT_EQ(std::count_if(first_feature.semantic_outputs.begin(),
                            first_feature.semantic_outputs.end(), [](const auto& output) {
                                return output.topology_type == PersistentTopologyType::edge;
                            }),
              12);
    EXPECT_EQ(std::count_if(first_feature.semantic_outputs.begin(),
                            first_feature.semantic_outputs.end(), [](const auto& output) {
                                return output.topology_type == PersistentTopologyType::vertex;
                            }),
              8);
    EXPECT_EQ(first_feature.semantic_outputs.size(), first_topology.face_count +
                                                         first_topology.edge_count +
                                                         first_topology.vertex_count);
    EXPECT_TRUE(first.feature_results.front().topology_history_complete);
    EXPECT_FALSE(first.feature_results.front().topology_history.evidence_digest.empty());
    for (const auto& output : second.feature_results.front().semantic_outputs) {
        EXPECT_GE(output.local_id, 1U);
        const auto& topology = kernel.getTopology(second.geometry_id);
        if (output.topology_type == PersistentTopologyType::face)
            EXPECT_LE(output.local_id, topology.face_count);
        else if (output.topology_type == PersistentTopologyType::edge)
            EXPECT_LE(output.local_id, topology.edge_count);
        else if (output.topology_type == PersistentTopologyType::vertex)
            EXPECT_LE(output.local_id, topology.vertex_count);
        else
            ADD_FAILURE() << "semantic output has unspecified topology type";
        EXPECT_FALSE(output.evidence.evidence_digest.empty());
        EXPECT_FALSE(output.evidence.adjacent.empty());
    }
    const auto contains_slot = [&](const std::string& prefix) {
        return std::any_of(first_feature.semantic_outputs.begin(),
                           first_feature.semantic_outputs.end(), [&](const auto& output) {
                               return output.semantic_ref.output_slot.rfind(prefix, 0) == 0;
                           });
    };
    EXPECT_TRUE(contains_slot("START_BOUNDARY_FROM_PROFILE_EDGE/"));
    EXPECT_TRUE(contains_slot("END_BOUNDARY_FROM_PROFILE_EDGE/"));
    EXPECT_TRUE(contains_slot("VERTICAL_FROM_PROFILE_ENDPOINTS/"));
    EXPECT_TRUE(contains_slot("START_VERTEX_FROM_PROFILE_ENDPOINTS/"));
    EXPECT_TRUE(contains_slot("END_VERTEX_FROM_PROFILE_ENDPOINTS/"));
}

TEST(GeometryExchange, TopologyHistoryComposesBooleanAndSameDomainHistory) {
    OcctKernel kernel;
    ProfilePadSpec base;
    base.feature_id = "extrude-base";
    base.body_id = "body-main";
    base.profile_feature_id = "sketch-base";
    base.regions = {rectangular_region("base", 0, 0, 20, 20)};
    base.pad_length = 10;
    base.body_operation = "NEW_BODY";
    ProfilePadSpec add = base;
    add.feature_id = "extrude-add";
    add.input_feature_id = base.feature_id;
    add.profile_feature_id = "sketch-add";
    add.regions = {rectangular_region("add", 10, 0, 30, 20)};
    add.body_operation = "ADD";
    ProfilePadSpec remove = base;
    remove.feature_id = "cut-1";
    remove.input_feature_id = add.feature_id;
    remove.profile_feature_id = "sketch-cut";
    remove.regions = {rectangular_region("cut", 12, 5, 18, 15)};
    remove.body_operation = "REMOVE";

    const auto evaluation = kernel.evaluateProfilePadsWithHistory({base, add, remove});
    const auto repeated = kernel.evaluateProfilePadsWithHistory({base, add, remove});
    ASSERT_EQ(evaluation.feature_results.size(), 3U);
    EXPECT_EQ(kernel.getTopology(evaluation.geometry_id).solid_count, 1U);
    EXPECT_NEAR(kernel.getVolume(evaluation.geometry_id), 5400.0, 1.0e-6);
    const auto& add_history = evaluation.feature_results[1].topology_history;
    const auto& cut_history = evaluation.feature_results[2].topology_history;
    EXPECT_TRUE(std::any_of(
        add_history.lineage.begin(), add_history.lineage.end(),
        [](const TopologyLineage& value) { return value.kind == TopologyLineageKind::merged; }));
    EXPECT_TRUE(std::any_of(cut_history.lineage.begin(), cut_history.lineage.end(),
                            [](const TopologyLineage& value) {
                                return value.kind == TopologyLineageKind::modified ||
                                       value.kind == TopologyLineageKind::unchanged;
                            }));
    EXPECT_FALSE(cut_history.deleted.empty());
    EXPECT_TRUE(evaluation.feature_results[2].topology_history_complete);
    const auto& final_topology = kernel.getTopology(evaluation.geometry_id);
    const auto& final_outputs = evaluation.feature_results[2].semantic_outputs;
    EXPECT_EQ(final_outputs.size(), final_topology.face_count + final_topology.edge_count +
                                        final_topology.vertex_count);
    EXPECT_EQ(std::count_if(final_outputs.begin(), final_outputs.end(), [](const auto& output) {
                  return output.topology_type == PersistentTopologyType::edge;
              }),
              final_topology.edge_count);
    EXPECT_EQ(std::count_if(final_outputs.begin(), final_outputs.end(), [](const auto& output) {
                  return output.topology_type == PersistentTopologyType::vertex;
              }),
              final_topology.vertex_count);
    const auto merged_edge = std::find_if(
        evaluation.feature_results[1].topology_history.lineage.begin(),
        evaluation.feature_results[1].topology_history.lineage.end(), [&](const auto& lineage) {
            if (lineage.kind != TopologyLineageKind::merged)
                return false;
            return std::any_of(evaluation.feature_results[1].semantic_outputs.begin(),
                               evaluation.feature_results[1].semantic_outputs.end(),
                               [&](const auto& output) {
                                   return output.topology_type == PersistentTopologyType::edge &&
                                          output.semantic_ref.feature_id == lineage.result.feature_id &&
                                          output.semantic_ref.output_slot == lineage.result.output_slot;
                               });
        });
    EXPECT_NE(merged_edge, evaluation.feature_results[1].topology_history.lineage.end());
    EXPECT_EQ(evaluation.feature_results[1].topology_history.evidence_digest,
              repeated.feature_results[1].topology_history.evidence_digest);
    ASSERT_EQ(evaluation.feature_results[1].semantic_outputs.size(),
              repeated.feature_results[1].semantic_outputs.size());
    for (std::size_t index = 0; index < evaluation.feature_results[1].semantic_outputs.size(); ++index)
        EXPECT_EQ(evaluation.feature_results[1].semantic_outputs[index].semantic_ref.output_slot,
                  repeated.feature_results[1].semantic_outputs[index].semantic_ref.output_slot);
    for (const auto& tombstone : cut_history.deleted) {
        EXPECT_FALSE(
            std::any_of(evaluation.feature_results[2].semantic_outputs.begin(),
                        evaluation.feature_results[2].semantic_outputs.end(),
                        [&](const SemanticTopologyOutput& output) {
                            return output.semantic_ref.feature_id == tombstone.source.feature_id &&
                                   output.semantic_ref.output_slot == tombstone.source.output_slot;
                        }));
    }
}

TEST(GeometryExchange, RevolveProvidesCompleteTopologyHistory) {
    OcctKernel kernel;
    ProfilePadSpec revolve;
    revolve.feature_id = "revolve-1";
    revolve.body_id = "body-main";
    revolve.profile_feature_id = "sketch-revolve";
    revolve.regions = {rectangular_region("section", 5, 0, 10, 5)};
    revolve.generator = "REVOLVE";
    revolve.revolve_angle = 2.0 * 3.14159265358979323846;
    revolve.axis_start = {0, -10};
    revolve.axis_end = {0, 10};
    revolve.body_operation = "NEW_BODY";

    const auto evaluation = kernel.evaluateProfilePadsWithHistory({revolve});
    ASSERT_EQ(evaluation.feature_results.size(), 1U);
    EXPECT_TRUE(evaluation.feature_results.front().topology_history_complete);
    const auto topology = kernel.getTopology(evaluation.geometry_id);
    EXPECT_EQ(evaluation.feature_results.front().semantic_outputs.size(),
              topology.face_count + topology.edge_count + topology.vertex_count);
    EXPECT_NEAR(kernel.getVolume(evaluation.geometry_id), 375.0 * 3.14159265358979323846, 1e-6);
}

TEST(GeometryExchange, RevolveAboutProfileBoundaryHasCompleteHistory) {
    OcctKernel kernel;
    ProfilePadSpec revolve;
    revolve.feature_id = "revolve-boundary";
    revolve.body_id = "body";
    revolve.profile_feature_id = "sketch";
    revolve.regions = {rectangular_region("section", 5, 2, 10, 10)};
    revolve.generator = "REVOLVE";
    revolve.axis_start = {5, 2};
    revolve.axis_end = {5, 10};
    revolve.body_operation = "NEW_BODY";
    for (const double angle : {std::acos(-1.0), 2 * std::acos(-1.0)}) {
        SCOPED_TRACE(angle);
        revolve.revolve_angle = angle;
        const auto evaluation = kernel.evaluateProfilePadsWithHistory({revolve});
        const auto topology = kernel.getTopology(evaluation.geometry_id);
        EXPECT_TRUE(evaluation.feature_results.back().topology_history_complete);
        EXPECT_EQ(evaluation.feature_results.back().semantic_outputs.size(), topology.face_count + topology.edge_count + topology.vertex_count);
        EXPECT_NEAR(kernel.getVolume(evaluation.geometry_id), 100 * angle, 1e-6);
        const auto repeat = kernel.evaluateProfilePadsWithHistory({revolve});
        EXPECT_EQ(evaluation.feature_results.back().topology_history.evidence_digest, repeat.feature_results.back().topology_history.evidence_digest);
    }
}

TEST(GeometryExchange, NamingFixtureCutRetainsModifiedTopFace) {
    OcctKernel kernel;
    ProfilePadSpec base;
    base.feature_id = "extrude-1";
    base.body_id = "body-main";
    base.profile_feature_id = "sketch-base";
    base.regions = {rectangular_region("base", 0, 0, 20, 20)};
    base.pad_length = 10;
    base.body_operation = "NEW_BODY";
    ProfilePadSpec hole;
    hole.feature_id = "cut-1";
    hole.body_id = "body-main";
    hole.input_feature_id = base.feature_id;
    hole.profile_feature_id = "sketch-hole";
    hole.regions = {rectangular_region("hole", 5, 5, 15, 15)};
    hole.pad_length = 10;
    hole.body_operation = "REMOVE";

    const auto result = kernel.evaluateProfilePads({base, hole});
    EXPECT_EQ(kernel.getTopology(result).solid_count, 1U);
    EXPECT_NEAR(kernel.getVolume(result), 3000.0, 1.0e-6);
    EXPECT_EQ(faces_on_z(kernel.getTopology(result), 10.0), 1U);
}

TEST(GeometryExchange, NamingFixtureCutDeletesOriginalTopFace) {
    OcctKernel kernel;
    ProfilePadSpec base;
    base.regions = {rectangular_region("base", 0, 0, 20, 20)};
    base.pad_length = 10;
    base.body_operation = "NEW_BODY";
    ProfilePadSpec remove_top;
    remove_top.regions = {rectangular_region("top-half", 0, 0, 20, 20)};
    remove_top.pad_length = 5;
    remove_top.body_operation = "REMOVE";
    remove_top.plane_origin = {0, 0, 5};
    remove_top.plane_normal = {0, 0, 1};
    remove_top.plane_u_direction = {1, 0, 0};

    base.feature_id = "extrude-1";
    base.body_id = "body-main";
    base.profile_feature_id = "sketch-base";
    remove_top.feature_id = "cut-top";
    remove_top.body_id = "body-main";
    remove_top.input_feature_id = base.feature_id;
    remove_top.profile_feature_id = "sketch-cut";
    const auto evaluation = kernel.evaluateProfilePadsWithHistory({base, remove_top});
    EXPECT_EQ(kernel.getTopology(evaluation.geometry_id).solid_count, 1U);
    EXPECT_NEAR(kernel.getVolume(evaluation.geometry_id), 2000.0, 1.0e-6);
    EXPECT_EQ(faces_on_z(kernel.getTopology(evaluation.geometry_id), 10.0), 0U);
    EXPECT_EQ(faces_on_z(kernel.getTopology(evaluation.geometry_id), 5.0), 1U);
    const auto& deleted = evaluation.feature_results.back().topology_history.deleted;
    EXPECT_TRUE(std::any_of(deleted.begin(), deleted.end(), [](const auto& tombstone) {
        return tombstone.source.output_slot.rfind("END_VERTEX_FROM_PROFILE_ENDPOINTS/", 0) == 0;
    }));
}

TEST(GeometryExchange, NamingFixtureSideOpeningCreatesTwoAmbiguousFaceCandidates) {
    OcctKernel kernel;
    ProfilePadSpec base;
    base.feature_id = "extrude-1";
    base.body_id = "body-main";
    base.profile_feature_id = "sketch-base";
    base.regions = {rectangular_region("base", 0, 0, 20, 20)};
    base.pad_length = 10;
    base.body_operation = "NEW_BODY";
    ProfilePadSpec notch;
    notch.feature_id = "cut-1";
    notch.body_id = "body-main";
    notch.input_feature_id = base.feature_id;
    notch.profile_feature_id = "sketch-notch";
    notch.regions = {rectangular_region("notch", 8, 0, 12, 5)};
    notch.pad_length = 10;
    notch.body_operation = "REMOVE";

    const auto evaluation = kernel.evaluateProfilePadsWithHistory({base, notch});
    EXPECT_EQ(kernel.getTopology(evaluation.geometry_id).solid_count, 1U);
    EXPECT_EQ(faces_on_y(kernel.getTopology(evaluation.geometry_id), 0.0), 2U);
    ASSERT_EQ(evaluation.feature_results.size(), 2U);
    const auto& cut = evaluation.feature_results.back();
    EXPECT_TRUE(cut.topology_history_complete);
    const auto ambiguity = std::find_if(
        cut.topology_history.ambiguous.begin(), cut.topology_history.ambiguous.end(),
        [](const AmbiguousLineage& value) {
            return value.sources.size() == 1U &&
                   value.sources.front().output_slot ==
                       "SIDE_FROM_PROFILE_EDGE/base-edge-0";
        });
    ASSERT_NE(ambiguity, cut.topology_history.ambiguous.end());
    EXPECT_EQ(ambiguity->diagnostic_code, "TOPOLOGY_SPLIT_AMBIGUOUS");
    EXPECT_EQ(ambiguity->candidates.size(), 2U);
    EXPECT_TRUE(std::any_of(cut.topology_history.ambiguous.begin(),
                            cut.topology_history.ambiguous.end(), [](const auto& value) {
                                return !value.sources.empty() &&
                                       (value.sources.front().output_slot.find("BOUNDARY_") !=
                                            std::string::npos ||
                                        value.sources.front().output_slot.find("VERTICAL_") !=
                                            std::string::npos);
                            }));
}

TEST(GeometryExchange, NamingFixtureXZThroughCutKeepsSixBaseFacesAndAddsFourHoleFaces) {
    OcctKernel kernel;
    ProfilePadSpec base;
    base.feature_id = "extrude-base";
    base.body_id = "body-main";
    base.profile_feature_id = "sketch-base";
    base.regions = {rectangular_region("base", 0, 0, 20, 20)};
    base.pad_length = 10;
    base.body_operation = "NEW_BODY";

    ProfilePadSpec hole;
    hole.feature_id = "cut-hole";
    hole.body_id = "body-main";
    hole.input_feature_id = base.feature_id;
    hole.profile_feature_id = "sketch-hole-xz";
    hole.regions = {rectangular_region("hole", 5, 2, 15, 8)};
    hole.pad_length = 20;
    hole.plane = "XZ";
    hole.reversed = true;
    hole.body_operation = "REMOVE";

    const auto evaluation = kernel.evaluateProfilePadsWithHistory({base, hole});
    ASSERT_EQ(evaluation.feature_results.size(), 2U);
    const auto& result = evaluation.feature_results.back();
    EXPECT_TRUE(result.topology_history_complete);
    EXPECT_TRUE(result.diagnostics.empty());
    EXPECT_EQ(kernel.getTopology(evaluation.geometry_id).face_count, 10U);
    const auto& topology = kernel.getTopology(evaluation.geometry_id);
    ASSERT_EQ(result.semantic_outputs.size(), topology.face_count + topology.edge_count +
                                                  topology.vertex_count);
    std::vector<std::uint64_t> local_ids;
    std::size_t base_faces = 0;
    std::size_t hole_faces = 0;
    std::size_t named_edges = 0;
    std::size_t named_vertices = 0;
    for (const auto& output : result.semantic_outputs) {
        local_ids.push_back((static_cast<std::uint64_t>(output.topology_type) << 56U) |
                            output.local_id);
        if (output.topology_type == PersistentTopologyType::face) {
            base_faces += output.semantic_ref.feature_id == base.feature_id ? 1U : 0U;
            hole_faces += output.semantic_ref.feature_id == hole.feature_id ? 1U : 0U;
        } else if (output.topology_type == PersistentTopologyType::edge) {
            ++named_edges;
        } else if (output.topology_type == PersistentTopologyType::vertex) {
            ++named_vertices;
        }
    }
    std::sort(local_ids.begin(), local_ids.end());
    EXPECT_EQ(std::adjacent_find(local_ids.begin(), local_ids.end()), local_ids.end());
    EXPECT_EQ(base_faces, 6U);
    EXPECT_EQ(hole_faces, 4U);
    EXPECT_EQ(named_edges, topology.edge_count);
    EXPECT_EQ(named_vertices, topology.vertex_count);
    EXPECT_TRUE(std::any_of(result.semantic_outputs.begin(), result.semantic_outputs.end(),
                            [&](const auto& output) {
                                return output.topology_type == PersistentTopologyType::edge &&
                                       output.semantic_ref.feature_id == hole.feature_id;
                            }));
    EXPECT_TRUE(std::any_of(result.semantic_outputs.begin(), result.semantic_outputs.end(),
                            [&](const auto& output) {
                                return output.topology_type == PersistentTopologyType::vertex &&
                                       output.semantic_ref.feature_id == hole.feature_id;
                            }));
}

TEST(GeometryExchange, NamingFixturePocketFromPlanarFaceCoversFinalShape) {
    OcctKernel kernel;
    ProfilePadSpec base;
    base.feature_id = "extrude-base";
    base.body_id = "body-main";
    base.profile_feature_id = "sketch-base";
    base.regions = {rectangular_region("base", 0, 0, 20, 20)};
    base.pad_length = 10;
    base.body_operation = "NEW_BODY";

    ProfilePadSpec pocket;
    pocket.feature_id = "cut-pocket";
    pocket.body_id = "body-main";
    pocket.input_feature_id = base.feature_id;
    pocket.profile_feature_id = "sketch-on-top-face";
    pocket.regions = {rectangular_region("pocket", 5, 5, 15, 15)};
    pocket.pad_length = 5;
    pocket.plane_origin = {0, 0, 10};
    pocket.plane_normal = {0, 0, 1};
    pocket.plane_u_direction = {1, 0, 0};
    pocket.reversed = true;
    pocket.body_operation = "REMOVE";

    const auto evaluation = kernel.evaluateProfilePadsWithHistory({base, pocket});
    const auto repeated = kernel.evaluateProfilePadsWithHistory({base, pocket});
    ASSERT_EQ(evaluation.feature_results.size(), 2U);
    ASSERT_EQ(repeated.feature_results.size(), 2U);
    const auto& result = evaluation.feature_results.back();
    EXPECT_TRUE(result.topology_history_complete);
    EXPECT_EQ(result.topology_history.evidence_digest,
              repeated.feature_results.back().topology_history.evidence_digest);
    ASSERT_EQ(result.semantic_outputs.size(),
              repeated.feature_results.back().semantic_outputs.size());
    const auto same_ref = [](const SemanticTopologyRef& left,
                             const SemanticTopologyRef& right) {
        return left.feature_id == right.feature_id &&
               left.output_slot == right.output_slot &&
               left.source_ids == right.source_ids;
    };
    for (std::size_t index = 0; index < result.semantic_outputs.size(); ++index) {
        EXPECT_TRUE(same_ref(result.semantic_outputs[index].semantic_ref,
                             repeated.feature_results.back()
                                 .semantic_outputs[index]
                                 .semantic_ref));
    }
    const auto& topology = kernel.getTopology(evaluation.geometry_id);
    EXPECT_EQ(result.semantic_outputs.size(), topology.face_count + topology.edge_count +
                                                  topology.vertex_count);
    EXPECT_NEAR(kernel.getVolume(evaluation.geometry_id), 3500.0, 1.0e-6);

    ProfileCurveSpec circle;
    circle.entity_id = "pocket-circle";
    circle.kind = "CIRCLE";
    circle.center = {10, 10};
    circle.radius = 4;
    ProfileRegionSpec circular_region;
    circular_region.id = "circular-pocket";
    circular_region.outer = {"circular-pocket-loop", {circle}};
    pocket.feature_id = "cut-circular-pocket";
    pocket.profile_feature_id = "sketch-circle-on-top-face";
    pocket.regions = {circular_region};
    const auto circular = kernel.evaluateProfilePadsWithHistory({base, pocket});
    const auto& circular_result = circular.feature_results.back();
    const auto& circular_topology = kernel.getTopology(circular.geometry_id);
    EXPECT_TRUE(circular_result.topology_history_complete);
    EXPECT_EQ(circular_result.semantic_outputs.size(), circular_topology.face_count +
                                                           circular_topology.edge_count +
                                                           circular_topology.vertex_count);

    ProfilePadSpec boss = pocket;
    boss.feature_id = "add-boss";
    boss.profile_feature_id = "sketch-boss-on-top-face";
    boss.regions = {rectangular_region("boss", 5, 5, 15, 15)};
    boss.reversed = false;
    boss.body_operation = "ADD";
    const auto added = kernel.evaluateProfilePadsWithHistory({base, boss});
    const auto& added_result = added.feature_results.back();
    const auto& added_topology = kernel.getTopology(added.geometry_id);
    EXPECT_TRUE(added_result.topology_history_complete);
    EXPECT_EQ(added_result.semantic_outputs.size(), added_topology.face_count +
                                                        added_topology.edge_count +
                                                        added_topology.vertex_count);

    ProfilePadSpec side_pocket = pocket;
    side_pocket.feature_id = "cut-side-pocket";
    side_pocket.profile_feature_id = "sketch-side-pocket-on-top-face";
    side_pocket.regions = {rectangular_region("side-pocket", 0, 5, 10, 15)};
    const auto opened = kernel.evaluateProfilePadsWithHistory({base, side_pocket});
    const auto& opened_result = opened.feature_results.back();
    const auto& opened_topology = kernel.getTopology(opened.geometry_id);
    EXPECT_TRUE(opened_result.topology_history_complete);
    EXPECT_EQ(opened_result.semantic_outputs.size(), opened_topology.face_count +
                                                         opened_topology.edge_count +
                                                         opened_topology.vertex_count);

    ProfilePadSpec side_face_pocket = pocket;
    side_face_pocket.feature_id = "cut-from-side-face";
    side_face_pocket.profile_feature_id = "sketch-on-side-face";
    side_face_pocket.regions = {rectangular_region("side-face-pocket", 5, 2, 15, 8)};
    side_face_pocket.plane_origin = {20, 0, 0};
    side_face_pocket.plane_normal = {1, 0, 0};
    side_face_pocket.plane_u_direction = {0, 1, 0};
    side_face_pocket.reversed = true;
    const auto side_cut = kernel.evaluateProfilePadsWithHistory({base, side_face_pocket});
    const auto& side_cut_result = side_cut.feature_results.back();
    const auto& side_cut_topology = kernel.getTopology(side_cut.geometry_id);
    EXPECT_TRUE(side_cut_result.topology_history_complete);
    EXPECT_EQ(side_cut_result.semantic_outputs.size(), side_cut_topology.face_count +
                                                           side_cut_topology.edge_count +
                                                           side_cut_topology.vertex_count);

    ProfileCurveSpec annulus_outer;
    annulus_outer.entity_id = "annulus-outer";
    annulus_outer.kind = "CIRCLE";
    annulus_outer.center = {10, 10};
    annulus_outer.radius = 6;
    ProfileCurveSpec annulus_inner = annulus_outer;
    annulus_inner.entity_id = "annulus-inner";
    annulus_inner.radius = 2;
    annulus_inner.reversed = true;
    ProfileRegionSpec annulus;
    annulus.id = "annular-pocket";
    annulus.outer = {"annulus-outer-loop", {annulus_outer}};
    annulus.holes = {{"annulus-inner-loop", {annulus_inner}}};
    ProfilePadSpec annular_pocket = pocket;
    annular_pocket.feature_id = "cut-annular-pocket";
    annular_pocket.profile_feature_id = "sketch-annulus-on-top-face";
    annular_pocket.regions = {annulus};
    const auto annular = kernel.evaluateProfilePadsWithHistory({base, annular_pocket});
    const auto& annular_result = annular.feature_results.back();
    const auto& annular_topology = kernel.getTopology(annular.geometry_id);
    EXPECT_TRUE(annular_result.topology_history_complete);
    EXPECT_EQ(annular_result.semantic_outputs.size(), annular_topology.face_count +
                                                          annular_topology.edge_count +
                                                          annular_topology.vertex_count);

    ProfilePadSpec two_pockets = pocket;
    two_pockets.feature_id = "cut-two-pockets";
    two_pockets.profile_feature_id = "sketch-two-pockets-on-top-face";
    two_pockets.regions = {rectangular_region("pocket-left", 2, 5, 7, 15),
                           rectangular_region("pocket-right", 13, 5, 18, 15)};
    const auto doubled = kernel.evaluateProfilePadsWithHistory({base, two_pockets});
    const auto& doubled_result = doubled.feature_results.back();
    const auto& doubled_topology = kernel.getTopology(doubled.geometry_id);
    EXPECT_TRUE(doubled_result.topology_history_complete);
    EXPECT_EQ(doubled_result.semantic_outputs.size(), doubled_topology.face_count +
                                                          doubled_topology.edge_count +
                                                          doubled_topology.vertex_count);

    ProfileCurveSpec arc;
    arc.entity_id = "pocket-arc";
    arc.kind = "ARC";
    arc.center = {10, 10};
    arc.radius = 5;
    arc.start_angle = 0;
    arc.end_angle = 3.14159265358979323846;
    ProfileCurveSpec diameter;
    diameter.entity_id = "pocket-diameter";
    diameter.kind = "LINE";
    diameter.start = {5, 10};
    diameter.end = {15, 10};
    ProfileRegionSpec semicircle;
    semicircle.id = "semicircle-pocket";
    semicircle.outer = {"semicircle-pocket-loop", {arc, diameter}};
    ProfilePadSpec arc_pocket = pocket;
    arc_pocket.feature_id = "cut-arc-pocket";
    arc_pocket.profile_feature_id = "sketch-arc-on-top-face";
    arc_pocket.regions = {semicircle};
    const auto arced = kernel.evaluateProfilePadsWithHistory({base, arc_pocket});
    const auto& arced_result = arced.feature_results.back();
    const auto& arced_topology = kernel.getTopology(arced.geometry_id);
    EXPECT_TRUE(arced_result.topology_history_complete);
    EXPECT_EQ(arced_result.semantic_outputs.size(), arced_topology.face_count +
                                                        arced_topology.edge_count +
                                                        arced_topology.vertex_count);

    ProfileCurveSpec spline;
    spline.entity_id = "pocket-spline";
    spline.kind = "SPLINE";
    spline.control_points = {{5, 10}, {8, 5}, {15, 8}, {14, 15}, {7, 15}};
    spline.degree = 3;
    spline.closed = true;
    ProfileRegionSpec spline_region;
    spline_region.id = "spline-pocket";
    spline_region.outer = {"spline-pocket-loop", {spline}};
    ProfilePadSpec spline_pocket = pocket;
    spline_pocket.feature_id = "cut-spline-pocket";
    spline_pocket.profile_feature_id = "sketch-spline-on-top-face";
    spline_pocket.regions = {spline_region};
    const auto splined = kernel.evaluateProfilePadsWithHistory({base, spline_pocket});
    const auto& splined_result = splined.feature_results.back();
    const auto& splined_topology = kernel.getTopology(splined.geometry_id);
    EXPECT_TRUE(splined_result.topology_history_complete);
    EXPECT_EQ(splined_result.semantic_outputs.size(), splined_topology.face_count +
                                                          splined_topology.edge_count +
                                                          splined_topology.vertex_count);
}

TEST(GeometryExchange, NamingFixturePocketFromObliquePlanarFaceCoversFinalShape) {
    OcctKernel kernel;
    const std::vector<Vec2> triangle{{0, 0}, {20, 0}, {0, 20}};
    ProfileRegionSpec triangular_region;
    triangular_region.id = "triangular-base";
    triangular_region.outer.id = "triangular-base-loop";
    for (std::size_t index = 0; index < triangle.size(); ++index) {
        ProfileCurveSpec edge;
        edge.entity_id = "triangle-edge-" + std::to_string(index);
        edge.kind = "LINE";
        edge.start = triangle[index];
        edge.end = triangle[(index + 1) % triangle.size()];
        triangular_region.outer.curves.push_back(edge);
    }
    ProfilePadSpec base;
    base.feature_id = "extrude-triangular-base";
    base.body_id = "body-main";
    base.profile_feature_id = "sketch-triangular-base";
    base.regions = {triangular_region};
    base.pad_length = 10;
    base.body_operation = "NEW_BODY";

    const double inverse_sqrt_two = 1.0 / std::sqrt(2.0);
    ProfilePadSpec pocket;
    pocket.feature_id = "cut-oblique-face-pocket";
    pocket.body_id = "body-main";
    pocket.input_feature_id = base.feature_id;
    pocket.profile_feature_id = "sketch-on-oblique-face";
    pocket.regions = {rectangular_region("oblique-pocket", 5, 2, 15, 8)};
    pocket.pad_length = 5;
    pocket.plane_origin = {20, 0, 0};
    pocket.plane_normal = {inverse_sqrt_two, inverse_sqrt_two, 0};
    pocket.plane_u_direction = {-inverse_sqrt_two, inverse_sqrt_two, 0};
    pocket.reversed = true;
    pocket.body_operation = "REMOVE";

    const auto evaluation = kernel.evaluateProfilePadsWithHistory({base, pocket});
    ASSERT_EQ(evaluation.feature_results.size(), 2U);
    const auto& result = evaluation.feature_results.back();
    const auto& topology = kernel.getTopology(evaluation.geometry_id);
    EXPECT_TRUE(result.topology_history_complete);
    EXPECT_EQ(result.semantic_outputs.size(), topology.face_count + topology.edge_count +
                                                  topology.vertex_count);
    EXPECT_LT(kernel.getVolume(evaluation.geometry_id),
              kernel.getVolume(kernel.evaluateProfilePads({base})));
}

TEST(GeometryExchange, SolidFeatureChainFusesAndCutsOneBody) {
    OcctKernel kernel;
    ProfilePadSpec base;
    base.regions = {rectangular_region("base", 0, 0, 20, 20)};
    base.pad_length = 10;
    base.body_operation = "NEW_BODY";
    ProfilePadSpec add;
    add.regions = {rectangular_region("add", 10, 0, 30, 20)};
    add.pad_length = 10;
    add.body_operation = "ADD";
    ProfilePadSpec remove;
    remove.regions = {rectangular_region("cut", 12, 5, 18, 15)};
    remove.pad_length = 10;
    remove.body_operation = "REMOVE";

    const auto fused = kernel.evaluateProfilePads({base, add});
    EXPECT_EQ(kernel.getTopology(fused).solid_count, 1U);
    // Equal-height overlapping pads form one 30 x 20 x 10 box.  A raw OCCT
    // Fuse has the correct volume but retains section edges and exposes the top
    // as three faces; a Body result must merge those same-domain regions.
    EXPECT_EQ(kernel.getTopology(fused).face_count, 6U);
    EXPECT_EQ(kernel.getTopology(fused).edge_count, 12U);
    EXPECT_NEAR(kernel.getVolume(fused), 6000.0, 1.0e-6);
    const auto cut = kernel.evaluateProfilePads({base, add, remove});
    EXPECT_EQ(kernel.getTopology(cut).solid_count, 1U);
    EXPECT_NEAR(kernel.getVolume(cut), 5400.0, 1.0e-6);
}

TEST(GeometryExchange, OneBodyCanContainSeveralSolidsAndKeepBooleanHistory) {
    OcctKernel kernel;
    ProfilePadSpec first;
    first.feature_id = "pad-first";
    first.body_id = "body-stable";
    first.profile_feature_id = "sketch-first";
    first.regions = {rectangular_region("first", 0, 0, 10, 10)};
    first.pad_length = 10;
    first.body_operation = "NEW_BODY";

    ProfilePadSpec second = first;
    second.feature_id = "pad-second";
    second.profile_feature_id = "sketch-second";
    second.regions = {rectangular_region("second", 20, 0, 30, 10)};
    second.body_operation = "ADD";
    auto separated = kernel.evaluateProfilePadsWithHistory({first, second});
    EXPECT_EQ(kernel.getTopology(separated.geometry_id).solid_count, 2U);
    EXPECT_EQ(separated.feature_results.size(), 2U);
    EXPECT_EQ(separated.feature_results.back().body_id, "body-stable");
    EXPECT_TRUE(separated.feature_results.back().topology_history_complete);

    ProfilePadSpec bridge = first;
    bridge.feature_id = "pad-bridge";
    bridge.profile_feature_id = "sketch-bridge";
    bridge.regions = {rectangular_region("bridge", 8, 0, 22, 10)};
    bridge.body_operation = "ADD";
    auto joined = kernel.evaluateProfilePadsWithHistory({first, second, bridge});
    EXPECT_EQ(kernel.getTopology(joined.geometry_id).solid_count, 1U);
    EXPECT_EQ(joined.feature_results.back().body_id, "body-stable");

    ProfilePadSpec split = first;
    split.feature_id = "pocket-split";
    split.profile_feature_id = "sketch-split";
    split.regions = {rectangular_region("split", 14, -1, 16, 11)};
    split.body_operation = "REMOVE";
    auto cut = kernel.evaluateProfilePadsWithHistory({first, second, bridge, split});
    EXPECT_EQ(kernel.getTopology(cut.geometry_id).solid_count, 2U);
    EXPECT_EQ(cut.feature_results.back().body_id, "body-stable");
    EXPECT_TRUE(cut.feature_results.back().topology_history_complete);

    ProfilePadSpec two_regions = first;
    two_regions.feature_id = "pad-two-regions";
    two_regions.regions = {first.regions.front(), second.regions.front()};
    EXPECT_EQ(kernel.getTopology(kernel.evaluateProfilePads({two_regions})).solid_count, 2U);

    ProfilePadSpec no_change = first;
    no_change.feature_id = "pad-no-change";
    no_change.body_operation = "ADD";
    EXPECT_THROW(kernel.evaluateProfilePads({first, no_change}), std::invalid_argument);
    no_change.body_operation = "INTERSECT";
    EXPECT_THROW(kernel.evaluateProfilePads({first, no_change}), std::invalid_argument);
    no_change.body_operation = "REMOVE";
    EXPECT_THROW(kernel.evaluateProfilePads({first, no_change}), std::invalid_argument);
}

TEST(GeometryExchange, RevolveBuildsSolidAroundConstructionAxis) {
    OcctKernel kernel;
    ProfilePadSpec revolve;
    revolve.regions = {rectangular_region("profile", 5, -2, 10, 2)};
    revolve.generator = "REVOLVE";
    revolve.body_operation = "NEW_BODY";
    revolve.revolve_angle = 2.0 * 3.14159265358979323846;
    revolve.axis_start = {0, -10};
    revolve.axis_end = {0, 10};
    const auto result = kernel.evaluateProfilePads({revolve});
    EXPECT_EQ(kernel.getTopology(result).solid_count, 1U);
    EXPECT_NEAR(kernel.getVolume(result), 300.0 * 3.14159265358979323846, 1.0e-5);
}

TEST(GeometryExchange, ExplicitDatumFramePlacesExtrudeOffTheDefaultPlanes) {
    OcctKernel kernel;
    ProfilePadSpec extrude;
    extrude.regions = {rectangular_region("offset-profile", 0, 0, 10, 5)};
    extrude.pad_length = 8;
    extrude.body_operation = "NEW_BODY";
    extrude.plane_origin = {100, 20, 30};
    extrude.plane_normal = {1, 0, 0};
    extrude.plane_u_direction = {0, 1, 0};
    const auto result = kernel.evaluateProfilePads({extrude});
    const auto bounds = kernel.getBoundingBox(result);
    EXPECT_NEAR(bounds.min.x, 100, 1.0e-6);
    EXPECT_NEAR(bounds.max.x, 108, 1.0e-6);
    EXPECT_NEAR(bounds.min.y, 20, 1.0e-6);
    EXPECT_NEAR(bounds.max.y, 30, 1.0e-6);
    EXPECT_NEAR(bounds.min.z, 30, 1.0e-6);
    EXPECT_NEAR(bounds.max.z, 35, 1.0e-6);
}

TEST(GeometryExchange, ImportedSolidRepairRejectsMissingFace) {
    const auto box = BRepPrimAPI_MakeBox(10, 20, 30).Shape();
    BRep_Builder builder;
    TopoDS_Shell shell;
    builder.MakeShell(shell);
    TopExp_Explorer faces(box, TopAbs_FACE);
    ASSERT_TRUE(faces.More());
    faces.Next(); // A real hole must not be hidden by normalization.
    for (; faces.More(); faces.Next()) builder.Add(shell, faces.Current());
    TopoDS_Solid solid;
    builder.MakeSolid(solid);
    builder.Add(solid, shell);
    std::ostringstream stream;
    BRepTools::Write(solid, stream);
    const auto serialized = stream.str();
    OcctKernel kernel;
    const auto original = kernel.loadBrepr({serialized.begin(), serialized.end()});
    const auto frozen = kernel.serializeBrepr(original);
    EXPECT_THROW(kernel.repairImportedSolid(original), std::invalid_argument);
    EXPECT_EQ(kernel.serializeBrepr(original), frozen);
}

TEST(GeometryExchange, ImportedSolidRepairCorpus) {
    const char* path = std::getenv("OCCCCAD_TEST_IMPORT_BREP");
    if (!path) GTEST_SKIP() << "set OCCCCAD_TEST_IMPORT_BREP for a repair corpus";
    std::ifstream file(path, std::ios::binary);
    ASSERT_TRUE(file.good());
    const std::vector<uint8_t> bytes{std::istreambuf_iterator<char>(file), std::istreambuf_iterator<char>()};
    OcctKernel kernel;
    const auto original = kernel.loadBrepr(bytes);
    const auto frozen = kernel.serializeBrepr(original);
    const auto repaired = kernel.repairImportedSolid(original);
    EXPECT_EQ(kernel.serializeBrepr(original), frozen);
    EXPECT_EQ(kernel.getTopology(repaired).solid_count, 1U);
    EXPECT_GT(kernel.getVolume(repaired), 0.0);
    EXPECT_EQ(kernel.repairImportedSolid(repaired), repaired);
    EXPECT_EQ(kernel.repairImportedSolid(original), repaired); // Deterministic retry; input stays immutable.
}

TEST(GeometryExchange, SplitCompoundSolidsPreservesPlacementAndOccurrences) {
    OcctKernel kernel;
    const auto box = kernel.createRectangularPad({0, 0, 20, 10, 5, "XY"});
    const auto compound = kernel.combine({{box, {0, 0, 0}, {0, 0, 0, 1}},
        {box, {50, 0, 0}, {0, 0, 0, 1}}, {box, {50, 0, 0}, {0, 0, 0, 1}},
        {box, {50, 0, 0}, {0, 0, std::sqrt(0.5), std::sqrt(0.5)}}});
    const auto solids = kernel.splitSolids(compound);
    ASSERT_EQ(solids.size(), 4U); // Coincident occurrences must not be deduplicated.
    for (const auto& solid : solids) {
        EXPECT_EQ(kernel.getTopology(solid).solid_count, 1U);
        EXPECT_NEAR(kernel.getVolume(solid), 1000, 1e-6);
    }
    EXPECT_NEAR(kernel.getBoundingBox(solids[1]).min.x, 50, 1e-6);
    TemporaryStepFile step(kernel.serializeStep(compound));
    EXPECT_EQ(kernel.inspectStepRootCount(step.path().string()), 1U);
    const auto parsed = kernel.loadStep(step.path().string());
    const auto split = kernel.splitSolids(parsed);
    ASSERT_EQ(split.size(), 4U);
    EXPECT_NEAR(kernel.getBoundingBox(split[1]).min.x, 50, 1e-6);
    EXPECT_NEAR(kernel.getBoundingBox(split[3]).min.x, 40, 1e-6);
    EXPECT_NEAR(kernel.getBoundingBox(split[3]).max.y, 20, 1e-6);
    EXPECT_EQ(kernel.splitSolids(box).size(), 1U);
    EXPECT_EQ(kernel.repairImportedSolid(box), box);
    EXPECT_EQ(kernel.repairImportedSolid(compound),compound);
}

TEST(GeometryExchange, XdeSharedDefinitionsNestedPlacementRoundTrip) {
    OcctKernel kernel;
    const auto box=kernel.createBox(20,10,5);
    occccad::kernel::ExchangeGraph graph;
    graph.definitions.push_back({"part","Part 名称","PART",box,{}});
    graph.definitions.push_back({"distinct","Distinct business Part","PART",box,{}});
    occccad::kernel::ExchangeDefinition sub{"sub","Sub Assembly","PRODUCT","",{}};
    constexpr double q=0.7071067811865476;
    for(int i=0;i<100;++i) sub.children.push_back({"instance/"+std::to_string(i),"part","Pin "+std::to_string(i),{"",{double(i)*30,2,3},{0,0,q,q}}});
    graph.definitions.push_back(sub);
    graph.definitions.push_back({"root","Root Assembly","PRODUCT","",{
        {"sub1","sub","Sub.1",{"",{1,2,3},{0,0,0,1}}},
        {"sub2","sub","Sub.2",{"",{4,5,6},{0,0,q,q}}},
        {"other","distinct","Different Part",{}}
    }});
    graph.roots.push_back({"root","root","Root Assembly",{}});
    const auto bytes=kernel.writeStepGraph(graph);
    TemporaryStepFile file(bytes);
    auto imported=kernel.readStepGraph(file.path().string());
    for(int cycle=0;cycle<2;++cycle) {
        ASSERT_EQ(imported.definitions.size(),4U);
        ASSERT_EQ(imported.roots.size(),1U);
        size_t parts=0,products=0;
        std::string shared;
        for(const auto& def:imported.definitions) {
            if(def.kind=="PART") {
                ++parts;
                EXPECT_TRUE(def.name=="Part 名称" || def.name=="Distinct business Part");
                EXPECT_NEAR(kernel.getBoundingBox(def.geometry_id).min.x,0,1e-6);
                EXPECT_NEAR(kernel.getVolume(def.geometry_id),1000,1e-6);
            }else {
                ++products;
                if(def.name=="Sub Assembly") {
                    ASSERT_EQ(def.children.size(),100U);
                    shared=def.children[0].definition_id;
                    for(size_t i=0;i<100;++i) {
                        EXPECT_EQ(def.children[i].definition_id,shared);
                        EXPECT_EQ(def.children[i].name,"Pin "+std::to_string(i));
                        EXPECT_NEAR(def.children[i].placement.translation.x,double(i)*30,1e-6);
                        EXPECT_NEAR(std::abs(def.children[i].placement.rotation.z),q,1e-6);
                        EXPECT_NEAR(std::abs(def.children[i].placement.rotation.z*q+def.children[i].placement.rotation.w*q),1,1e-6);
                    }
                }else {
                    EXPECT_EQ(def.name,"Root Assembly"); ASSERT_EQ(def.children.size(),3U);
                    EXPECT_EQ(def.children[0].definition_id,def.children[1].definition_id);
                    EXPECT_NEAR(def.children[1].placement.translation.x,4,1e-6);
                }
            }
        }
        EXPECT_EQ(parts,2U);EXPECT_EQ(products,2U);EXPECT_FALSE(shared.empty());
        TemporaryStepFile again(kernel.writeStepGraph(imported));
        imported=kernel.readStepGraph(again.path().string());
    }
    auto one=graph;
    one.definitions[2].children.resize(1);
    const auto small=kernel.writeStepGraph(one);
    EXPECT_LT(bytes.size(),small.size()*15U); // 100 references must not copy 100 B-Reps.
}

TEST(GeometryExchange, XdeOperationRetainsEveryUniqueDefinition) {
    OcctKernel source(true);
    ExchangeGraph graph;
    for (int i=1;i<=32;++i) {
        const auto id="part-"+std::to_string(i);
        graph.definitions.push_back({id,id,"PART",source.createBox(i,2,3),{}});
        graph.roots.push_back({id,id,id,{}});
    }
    TemporaryStepFile file(source.writeStepGraph(graph));
    OcctKernel target(true);
    const auto imported=target.readStepGraph(file.path().string());
    int parts=0;
    for (const auto& definition:imported.definitions) {
        if (definition.kind!="PART") continue;
        ++parts;
        ASSERT_EQ(definition.name.substr(0,5),"part-");
        const auto index=std::stoi(definition.name.substr(5));
        EXPECT_NEAR(target.getVolume(definition.geometry_id),index*6,1e-7);
    }
    EXPECT_EQ(parts,32);
}

TEST(GeometryExchange, ExternalReferencesKeepEmbeddedGeometryWithoutResolvingPaths) {
    OcctKernel kernel(true);
    ExchangeGraph source;
    source.definitions.push_back({"part","Embedded","PART",kernel.createBox(10,10,10),{}});
    source.roots.push_back({"root","part","Embedded",{}});
    TemporaryStepFile original(kernel.writeStepGraph(source));
    STEPControl_Reader reader;
    ASSERT_EQ(reader.ReadFile(original.path().string().c_str()),IFSelect_RetDone);
    const auto model=reader.StepModel();
    Handle(StepBasic_ProductDefinition) product;
    for (int i=1;i<=model->NbEntities();++i) {
        product=Handle(StepBasic_ProductDefinition)::DownCast(model->Value(i));
        if (!product.IsNull())break;
    }
    ASSERT_FALSE(product.IsNull());
    STEPConstruct_ExternRefs references(reader.WS());
    references.AddExternRef("/must-not-be-opened/occccad-reference.step",product,"STEP AP214");
    references.WriteExternRefs(1);
    StepData_StepWriter writer(model);
    writer.SendModel(Handle(StepData_Protocol)::DownCast(model->Protocol()));
    std::ostringstream stream;
    ASSERT_TRUE(writer.Print(stream));
    const auto bytes=stream.str();
    TemporaryStepFile external(std::vector<uint8_t>(bytes.begin(),bytes.end()));
    const auto imported=kernel.readStepGraph(external.path().string());
    ASSERT_EQ(imported.definitions.size(),1U);
    ASSERT_FALSE(imported.definitions[0].empty);
    EXPECT_NEAR(kernel.getVolume(imported.definitions[0].geometry_id),1000,1e-7);
    EXPECT_TRUE(std::any_of(imported.warnings.begin(),imported.warnings.end(),[](const auto& warning){return warning.code=="STEP_EXTERNAL_REFERENCES_SKIPPED";}));
}

TEST(GeometryExchange, XdeMultipleRootsPreserveSharedReferences) {
    OcctKernel kernel;
    occccad::kernel::ExchangeGraph graph;
    graph.definitions.push_back({"part","Part","PART",kernel.createBox(1,2,3),{}});
    graph.roots={{"a","part","first",{}},{"b","part","second",{"",{10,0,0},{0,0,0,1}}}};
    TemporaryStepFile file(kernel.writeStepGraph(graph));
    const auto read=kernel.readStepGraph(file.path().string());
    ASSERT_EQ(read.definitions.size(),2U);
    for(const auto& def:read.definitions) if(def.kind=="PRODUCT") {
        ASSERT_EQ(def.children.size(),2U);
        EXPECT_EQ(def.children[0].definition_id,def.children[1].definition_id);
        EXPECT_EQ(def.children[1].name,"second");
        EXPECT_NEAR(def.children[1].placement.translation.x,10,1e-6);
    }
}

TEST(GeometryExchange, XdeNormalizesSourceMetresToMillimetres) {
    OcctKernel kernel(true);
    ExchangeGraph graph;
    graph.definitions.push_back({"part","Units","PART",kernel.createBox(1,2,3),{}});
    graph.roots.push_back({"root","part","Units",{}});
    const auto bytes=kernel.writeStepGraph(graph);
    std::string content(bytes.begin(),bytes.end());
    const std::string millimetres="SI_UNIT(.MILLI.,.METRE.)";
    const auto offset=content.find(millimetres);
    ASSERT_NE(offset,std::string::npos);
    content.replace(offset,millimetres.size(),"SI_UNIT($,.METRE.)");
    TemporaryStepFile file(std::vector<uint8_t>(content.begin(),content.end()));
    const auto imported=kernel.readStepGraph(file.path().string());
    ASSERT_EQ(imported.definitions.size(),1U);
    const auto& id=imported.definitions[0].geometry_id;
    const auto bounds=kernel.getBoundingBox(id);
    EXPECT_NEAR(bounds.max.x-bounds.min.x,1000,1e-5);
    EXPECT_NEAR(bounds.max.y-bounds.min.y,2000,1e-5);
    EXPECT_NEAR(bounds.max.z-bounds.min.z,3000,1e-5);
    EXPECT_NEAR(kernel.getVolume(id),6e9,1e-3);
}

TEST(GeometryExchange, XdeColorsPreserveWireAndPointAppearance) {
    const std::vector<TopoDS_Shape> shapes={BRepBuilderAPI_MakeEdge(gp_Pnt(0,0,0),gp_Pnt(10,2,3)).Shape(),BRepBuilderAPI_MakeVertex(gp_Pnt(1,2,3)).Shape()};
    for (const auto& shape:shapes) {
        OcctKernel kernel(true);
        std::ostringstream stream;BRepTools::Write(shape,stream);const auto bytes=stream.str();
        ExchangeDefinition part{"part","Colored result","PART",kernel.loadBrepr({bytes.begin(),bytes.end()}),{}};
        part.appearance.color="#12ab34";part.appearance.opacity=.4;
        ExchangeGraph graph;graph.definitions.push_back(part);graph.roots.push_back({"root","part","Colored result",{}});
        TemporaryStepFile file(kernel.writeStepGraph(graph));
        const auto imported=kernel.readStepGraph(file.path().string());
        ASSERT_EQ(imported.definitions.size(),1U);
        EXPECT_EQ(imported.definitions[0].appearance.color,"#12ab34");
        ASSERT_TRUE(imported.definitions[0].appearance.opacity);
        EXPECT_NEAR(*imported.definitions[0].appearance.opacity,.4,1e-6);
    }
}

TEST(GeometryExchange, XdeColorsPreserveBodyAndFaceAcrossRepeatedRoundTrip) {
    OcctKernel kernel;
    ExchangeGraph graph;
    ExchangeDefinition part{"part", "Colored Part", "PART", kernel.createBox(1, 2, 3), {}};
    part.appearance = {"#d64a3a", {{1, "#3978bd"}, {3, "#000000"}}};
    graph.definitions.push_back(part);
    graph.roots = {{"root", "part", "Colored", {}}};
    for (int iteration = 0; iteration < 3; ++iteration) {
        TemporaryStepFile file(kernel.writeStepGraph(graph));
        graph = kernel.readStepGraph(file.path().string());
        ASSERT_EQ(graph.definitions.size(), 1U);
        const auto& appearance = graph.definitions.front().appearance;
        EXPECT_EQ(appearance.color, "#d64a3a");
        std::map<std::string, int> colors;
        for (const auto& face : appearance.faces) ++colors[face.color];
        EXPECT_EQ(colors["#3978bd"], 1);
        EXPECT_EQ(colors["#000000"], 1);
        EXPECT_NEAR(kernel.getVolume(graph.definitions.front().geometry_id), 6, 1e-8);
    }
}

TEST(GeometryExchange, XdeColorsPreserveMultipleBodySubshapes) {
    OcctKernel kernel;
    const auto a = kernel.createBox(1, 2, 3);
    const auto b = kernel.createBox(4, 5, 6);
    ExchangeDefinition part{"part", "Multicolor", "PART", kernel.combine({{a, {}, {}}, {b, {}, {}}}), {}};
    part.bodies = {{a, {"#d64a3a", {{1, "#000000"}}}}, {b, {"#3978bd", {}}}};
    ExchangeGraph graph{{part}, {{"root", "part", "Multicolor", {}}}};
    TemporaryStepFile file(kernel.writeStepGraph(graph));
    const auto read = kernel.readStepGraph(file.path().string());
    ASSERT_EQ(read.definitions.size(), 1U);
    std::map<std::string, int> colors;
    for (const auto& face : read.definitions.front().appearance.faces) ++colors[face.color];
    EXPECT_EQ(colors["#d64a3a"], 5);
    EXPECT_EQ(colors["#3978bd"], 6);
    EXPECT_EQ(colors["#000000"], 1);
    EXPECT_NEAR(kernel.getVolume(read.definitions.front().geometry_id), 126, 1e-8);
}

TEST(GeometryExchange, XdeColorsRejectInvalidColorAndSnapshotLocator) {
    OcctKernel kernel;
    ExchangeDefinition part{"part", "Invalid color", "PART", kernel.createBox(1, 2, 3), {}};
    part.appearance.color = "#xyzxyz";
    ExchangeGraph graph{{part}, {{"root", "part", "", {}}}};
    EXPECT_THROW(kernel.writeStepGraph(graph), std::invalid_argument);
    graph.definitions.front().appearance = {"", {{7, "#000000"}}};
    EXPECT_THROW(kernel.writeStepGraph(graph), std::invalid_argument);
}

TEST(GeometryExchange, XdeColorsPreserveSharedOccurrenceOverrides) {
    OcctKernel kernel;
    ExchangeDefinition part{"part", "Shared", "PART", kernel.createBox(1, 2, 3), {}};
    part.appearance.color = "#d64a3a";
    ExchangeDefinition product{"product", "Assembly", "PRODUCT", "", {
        {"a", "part", "First", {}, "#3978bd"},
        {"b", "part", "Second", {"", {5, 0, 0}, {0, 0, 0, 1}}, "#3b9863"}
    }};
    ExchangeGraph graph{{part, product}, {{"root", "product", "Assembly", {}}}};
    TemporaryStepFile file(kernel.writeStepGraph(graph));
    const auto read = kernel.readStepGraph(file.path().string());
    ASSERT_EQ(read.definitions.size(), 2U);
    for (const auto& def : read.definitions) if (def.kind == "PRODUCT") {
        ASSERT_EQ(def.children.size(), 2U);
        EXPECT_EQ(def.children[0].definition_id, def.children[1].definition_id);
        EXPECT_EQ(def.children[0].color, "#3978bd");
        EXPECT_EQ(def.children[1].color, "#3b9863");
    }
}

TEST(GeometryExchange, XdeOpacityPreservesBodyFacesAndZeroAcrossRoundTrip) {
    OcctKernel kernel;
    ExchangeDefinition part{"part", "Transparent", "PART", kernel.createBox(1, 2, 3), {}};
    part.appearance = {"#d64a3a", {{1, "#3978bd", .25}, {2, "#000000", 1.0}, {3, "#d64a3a", 0.0}}, .6};
    ExchangeGraph graph{{part}, {{"root", "part", "Transparent", {}}}};
    for (int iteration = 0; iteration < 3; ++iteration) {
        TemporaryStepFile file(kernel.writeStepGraph(graph));
        graph = kernel.readStepGraph(file.path().string());
        ASSERT_EQ(graph.definitions.size(), 1U);
        const auto& appearance = graph.definitions.front().appearance;
        ASSERT_TRUE(appearance.opacity.has_value());
        EXPECT_NEAR(*appearance.opacity, .6, 1e-6);
        std::map<std::string, double> opacity;
        for (const auto& face : appearance.faces) opacity[face.color] = face.opacity.value_or(*appearance.opacity);
        EXPECT_NEAR(opacity.at("#3978bd"), .25, 1e-6);
        EXPECT_NEAR(opacity.at("#000000"), 1.0, 1e-6);
        EXPECT_NEAR(opacity.at("#d64a3a"), 0.0, 1e-6);
        EXPECT_NEAR(kernel.getVolume(graph.definitions.front().geometry_id), 6, 1e-8);
    }
}

TEST(GeometryExchange, XdeOpacityPreservesSharedOccurrenceOverrides) {
    OcctKernel kernel;
    ExchangeDefinition part{"part", "Shared", "PART", kernel.createBox(1, 2, 3), {}};
    part.appearance.color = "#d64a3a";
    ExchangeDefinition product{"product", "Assembly", "PRODUCT", "", {
        {"a", "part", "First", {}, "#3978bd", .25},
        {"b", "part", "Second", {"", {5, 0, 0}, {0, 0, 0, 1}}, "#3b9863", 0.0}
    }};
    TemporaryStepFile file(kernel.writeStepGraph({{part, product}, {{"root", "product", "Assembly", {}}}}));
    const auto read = kernel.readStepGraph(file.path().string());
    ASSERT_EQ(read.definitions.size(), 2U);
    for (const auto& def : read.definitions) if (def.kind == "PRODUCT") {
        ASSERT_EQ(def.children.size(), 2U);
        EXPECT_EQ(def.children[0].definition_id, def.children[1].definition_id);
        ASSERT_TRUE(def.children[0].opacity.has_value());
        ASSERT_TRUE(def.children[1].opacity.has_value());
        EXPECT_NEAR(*def.children[0].opacity, .25, 1e-6);
        EXPECT_NEAR(*def.children[1].opacity, 0.0, 1e-6);
    }
}

TEST(GeometryExchange, XdeOpacityRejectsOutOfRangeValues) {
    OcctKernel kernel;
    ExchangeDefinition part{"part", "Invalid", "PART", kernel.createBox(1, 2, 3), {}};
    part.appearance.opacity = 1.01;
    EXPECT_THROW(kernel.writeStepGraph({{part}, {{"root", "part", "", {}}}}), std::invalid_argument);
    part.appearance.opacity = 0.5;
    part.appearance.faces = {{1, "#000000", -.01}};
    EXPECT_THROW(kernel.writeStepGraph({{part}, {{"root", "part", "", {}}}}), std::invalid_argument);
}

TEST(GeometryExchange, XdeRejectsCyclicAndInvalidPlacementGraphs) {
    OcctKernel kernel;
    occccad::kernel::ExchangeGraph graph;
    graph.definitions.push_back({"p","P","PRODUCT","",{{"self","p","self",{}}}});
    graph.roots.push_back({"root","p","P",{}});
    EXPECT_THROW(kernel.writeStepGraph(graph),std::invalid_argument);
    graph.definitions[0].children.clear();
    graph.definitions[0].kind="PART";graph.definitions[0].geometry_id=kernel.createBox(1,2,3);
    graph.roots[0].placement.rotation.w=2;
    EXPECT_THROW(kernel.writeStepGraph(graph),std::invalid_argument);
}

TEST(GeometryExchange, RepositoryStepFixturesContainImportableSolidGeometry) {
    OcctKernel kernel;
    const std::vector<std::filesystem::path> fixtures = {
        std::filesystem::path(OCCCCAD_MODEL_FIXTURE_DIR) / "Bottom Support - Bottom Support.step",
        std::filesystem::path(OCCCCAD_MODEL_FIXTURE_DIR) /
            "Windmill Head Cover - Windmill Head Cover.step",
    };
    for (const auto& fixture : fixtures) {
        SCOPED_TRACE(fixture.string());
        ASSERT_TRUE(std::filesystem::is_regular_file(fixture));
        const auto roots = kernel.inspectStepRootCount(fixture.string());
        ASSERT_GT(roots, 0U);
        for (uint32_t index = 1; index <= roots; ++index) {
            const auto imported = kernel.loadStepRoot(fixture.string(), index);
            EXPECT_GT(kernel.getVolume(imported), 0.0);
            EXPECT_GT(kernel.getTopology(imported).solid_count, 0U);
        }
    }
}


ImportTopologySeed imported_box_seed(OcctKernel& kernel, const std::vector<uint8_t>& bytes) {
    ImportTopologySeed seed;
    seed.feature_id = "import-test";
    seed.body_id = "body-main";
    seed.brep_sha256 = make_geometry_id(std::string(bytes.begin(), bytes.end())).substr(7);
    const auto topology = kernel.getTopology(kernel.loadBrepr(bytes));
    // Fixed fixture allocations stand in for independently allocated persisted IDs.
    int allocation = 97;
    for (const auto& face : topology.faces)
        seed.identities.push_back({"opaque-" + std::to_string(allocation++), PersistentTopologyType::face, face.local_id});
    for (const auto& edge : topology.edges)
        seed.identities.push_back({"opaque-" + std::to_string(allocation++), PersistentTopologyType::edge, edge.local_id});
    for (const auto& vertex : topology.vertices)
        seed.identities.push_back({"opaque-" + std::to_string(allocation++), PersistentTopologyType::vertex, vertex.local_id});
    return seed;
}

TEST(GeometryExchange, XdeSolidCompoundIsOneNamedPartDefinition) {
    OcctKernel kernel;
    const auto box=kernel.createBox(2,3,4);
    const auto compound=kernel.combine({{box,{0,0,0},{0,0,0,1}},{box,{10,0,0},{0,0,0,1}}});
    occccad::kernel::ExchangeGraph graph;
    graph.definitions.push_back({"multi","Multisolid Part","PART",compound,{}});
    graph.roots.push_back({"root","multi","Multisolid Part",{}});
    TemporaryStepFile file(kernel.writeStepGraph(graph));
    const auto imported=kernel.readStepGraph(file.path().string());
    ASSERT_EQ(imported.definitions.size(),1U);
    const auto id=kernel.repairImportedSolid(imported.definitions[0].geometry_id);
    EXPECT_EQ(kernel.getTopology(id).solid_count,2U);
    const auto bytes=kernel.serializeBrepr(id);
    const auto seed=imported_box_seed(kernel,bytes);
    const auto result=kernel.evaluateProfilePadsWithHistory({},bytes,&seed);
    EXPECT_EQ(kernel.getTopology(result.geometry_id).solid_count,2U);
}

TEST(GeometryExchange, ImportedNamingAdjacencyMatchesTopologicalOracle) {
    for (bool cut : {false, true}) {
    for (const auto& shape : {BRepPrimAPI_MakeBox(20, 30, 40).Shape(), BRepPrimAPI_MakeCylinder(10, 20).Shape()}) {
        std::ostringstream stream;
        BRepTools::Write(shape, stream);
        const auto serialized = stream.str();
        const std::vector<uint8_t> bytes(serialized.begin(), serialized.end());
        OcctKernel kernel;
        auto seed = imported_box_seed(kernel, bytes);
        std::reverse(seed.identities.begin(), seed.identities.end());
        ProfilePadSpec pocket;
        pocket.feature_id="pocket";pocket.body_id=seed.body_id;pocket.profile_feature_id="profile";
        pocket.input_feature_id=seed.feature_id;pocket.body_operation="REMOVE";pocket.pad_length=10;
        pocket.regions={rectangular_region("pocket-region",2,2,6,6)};
        const auto evaluation = kernel.evaluateProfilePadsWithHistory(cut?std::vector<ProfilePadSpec>{pocket}:std::vector<ProfilePadSpec>{}, bytes, &seed);
        const auto& outputs = evaluation.feature_results.back().semantic_outputs;
        TopoDS_Shape restored;
        BRep_Builder builder;
        const auto result_bytes=kernel.serializeBrepr(evaluation.geometry_id);
        std::istringstream input(std::string(result_bytes.begin(),result_bytes.end()));
        BRepTools::Read(restored, input, builder);
        TopTools_IndexedMapOfShape faces, edges, vertices;
        TopExp::MapShapes(restored, TopAbs_FACE, faces);
        TopExp::MapShapes(restored, TopAbs_EDGE, edges);
        TopExp::MapShapes(restored, TopAbs_VERTEX, vertices);
        const auto resolve = [&](const auto& output) {
            const auto& map = output.topology_type == PersistentTopologyType::face ? faces :
                output.topology_type == PersistentTopologyType::edge ? edges : vertices;
            return map(static_cast<int>(output.local_id));
        };
        const auto key=[](const SemanticTopologyRef& ref){std::string out=ref.feature_id+"/"+ref.output_slot;for(const auto& id:ref.source_ids)out+='\0'+id;return out;};
        // Independent pairwise oracle: same-dimensional objects share a
        // boundary; different dimensions require actual containment.
        const auto adjacent = [](const TopoDS_Shape& a, const TopoDS_Shape& b) {
            if (a.ShapeType() == b.ShapeType()) {
                const auto boundary = a.ShapeType() == TopAbs_FACE ? TopAbs_EDGE : TopAbs_VERTEX;
                TopTools_IndexedMapOfShape left, right;
                TopExp::MapShapes(a, boundary, left);
                TopExp::MapShapes(b, boundary, right);
                for (int index = 1; index <= left.Extent(); ++index)
                    if (right.Contains(left(index))) return true;
                return false;
            }
            const auto& owner = a.ShapeType() < b.ShapeType() ? a : b;
            const auto& member = a.ShapeType() < b.ShapeType() ? b : a;
            TopTools_IndexedMapOfShape children;
            TopExp::MapShapes(owner, member.ShapeType(), children);
            return children.Contains(member);
        };
        for (std::size_t i = 0; i < outputs.size(); ++i) {
            std::set<std::string> expected, actual;
            for (std::size_t j = 0; j < outputs.size(); ++j)
                if (i != j && adjacent(resolve(outputs[i]), resolve(outputs[j])))
                    expected.insert(key(outputs[j].semantic_ref));
            for (const auto& neighbor : outputs[i].evidence.adjacent) {
                actual.insert(key(neighbor));
            }
            EXPECT_EQ(actual.size(), outputs[i].evidence.adjacent.size());
            EXPECT_EQ(actual, expected);
        }
    }
    }
}

TEST(GeometryExchange, FrozenImportStageRestoresEvidenceAndKeepsColdHistory) {
    OcctKernel source;
    const auto bytes=source.serializeBrepr(source.createBox(20,20,10));
    const auto seed=imported_box_seed(source,bytes);
    const auto root=source.evaluateProfilePadsWithHistory({},bytes,&seed);
    PartRuntimeOptions runtime;
    runtime.base_stage=PartBaseStage{root.geometry_id,true,root.feature_results.front()};
    PartRuntimeStats stats;runtime.stats=&stats;
    ProfilePadSpec pocket;pocket.feature_id="pocket";pocket.body_id=seed.body_id;pocket.profile_feature_id="profile";
    pocket.input_feature_id=seed.feature_id;pocket.body_operation="REMOVE";pocket.pad_length=6;
    pocket.regions={rectangular_region("region",2,2,6,6)};
    OcctKernel fresh;
    const auto hydrated=fresh.evaluateProfilePadsWithHistory({},bytes,&seed,runtime);
    EXPECT_TRUE(stats.base_stage_restored);EXPECT_EQ(stats.face_evidence_computed,0U);EXPECT_EQ(stats.volume_integrations,0U);
    EXPECT_EQ(hydrated.geometry_id,root.geometry_id);
    const auto fast=fresh.evaluateProfilePadsWithHistory({pocket},bytes,&seed,runtime);
    EXPECT_TRUE(stats.base_stage_restored);EXPECT_GT(stats.face_evidence_reused,0U);
    const auto frozen=fresh.serializeBrepr(fast.geometry_id);
    EXPECT_NEAR(fresh.getVolume(fast.geometry_id),4000-96,1e-7);
    runtime.force_cold=true;
    const auto cold=fresh.evaluateProfilePadsWithHistory({pocket},bytes,&seed,runtime);
    EXPECT_EQ(cold.geometry_id,fast.geometry_id);
    EXPECT_EQ(cold.feature_results.back().topology_history.evidence_digest,fast.feature_results.back().topology_history.evidence_digest);
    EXPECT_EQ(frozen,fresh.serializeBrepr(cold.geometry_id));
    runtime.force_cold=false;runtime.base_stage->geometry_id="sha256:wrong";
    EXPECT_THROW(fresh.evaluateProfilePadsWithHistory({pocket},bytes,&seed,runtime),std::invalid_argument);
    runtime.base_stage->geometry_id=root.geometry_id;
    runtime.base_stage->root.semantic_outputs.front().semantic_ref.source_ids={"different-allocation"};
    EXPECT_THROW(fresh.evaluateProfilePadsWithHistory({pocket},bytes,&seed,runtime),std::invalid_argument);
    runtime.base_stage->root=root.feature_results.front();
    runtime.base_stage->validated=false;
    EXPECT_THROW(fresh.evaluateProfilePadsWithHistory({pocket},bytes,&seed,runtime),std::invalid_argument);
    EXPECT_NEAR(fresh.getVolume(root.geometry_id),4000,1e-7) << "rejected source evidence must not poison resident mass facts";
}

TEST(GeometryExchange, MultiSolidMaterialPredicatesDoNotIntegrateMass) {
    for(double offset:{5.,20.})for(const auto& op:{std::string("ADD"),std::string("REMOVE")}) {
        SCOPED_TRACE(std::to_string(offset)+op);
        OcctKernel kernel;
        const auto box=kernel.createBox(10,10,10);
        const auto source=kernel.combine({{box,{0,0,0},{0,0,0,1}},{box,{offset,0,0},{0,0,0,1}}});
        const auto bytes=kernel.serializeBrepr(source);const auto seed=imported_box_seed(kernel,bytes);
        ProfilePadSpec spec;spec.feature_id="material";spec.body_id=seed.body_id;spec.profile_feature_id="sketch";
        spec.input_feature_id=seed.feature_id;spec.body_operation=op;spec.pad_length=10;
        spec.regions={rectangular_region("region",12,0,22,10)};
        const auto result=kernel.evaluateProfilePadsWithHistory({spec},bytes,&seed);
        OcctKernel oracle;const auto loaded=oracle.loadBrepr(kernel.serializeBrepr(result.geometry_id));
        const double expected=op=="ADD"?(offset==5?2700.:2800.):(offset==5?1700.:1800.);
        EXPECT_NEAR(kernel.getVolume(result.geometry_id),expected,1e-7);
        EXPECT_NEAR(kernel.getVolume(result.geometry_id),oracle.getVolume(loaded),1e-7);
        EXPECT_TRUE(result.feature_results.back().topology_history_complete);
    }
}

TEST(GeometryExchange, FreshCancellationPreventsCheckpointAdmission) {
    OcctKernel kernel;ProfilePadSpec spec;spec.feature_id="cancel";spec.body_id="body";spec.profile_feature_id="sketch";
    spec.pad_length=10;spec.regions={rectangular_region("region",0,0,10,10)};
    PartRuntimeOptions options;options.stage_keys={"cancelled-complete-stage"};options.cancelled=[](){return false;};options.fresh_cancelled=[](){return true;};
    EXPECT_THROW(kernel.evaluateProfilePadsWithHistory({spec},{},nullptr,options),std::runtime_error);
    EXPECT_EQ(kernel.runtime_cache_bytes(),0U);
}

TEST(GeometryExchange, BorrowedBrepSurvivesEvictionAndKernelLifetime) {
    std::shared_ptr<const std::vector<uint8_t>> borrowed;
    std::vector<uint8_t> original;
    { OcctKernel kernel;const auto id=kernel.createBox(10,20,30);
      borrowed=kernel.borrowBrepr(id);original=kernel.serializeBrepr(id);
      EXPECT_EQ(borrowed,kernel.borrowBrepr(id));kernel.unload(id);EXPECT_EQ(*borrowed,original); }
    EXPECT_EQ(*borrowed,original);OcctKernel restored;EXPECT_NEAR(restored.getVolume(restored.loadBrepr(*borrowed)),6000,1e-8);
}

TEST(GeometryExchange, DerivedPropertiesAreDemandOnlyAndPrivateCopiesReuseGeometryFacts) {
    OcctKernel kernel;
    const auto base=kernel.createBox(20,20,20);const auto bytes=kernel.serializeBrepr(base);
    const auto seed=imported_box_seed(kernel,bytes);
    const auto root=kernel.evaluateProfilePadsWithHistory({},bytes,&seed);
    ProfilePadSpec fillet;fillet.feature_id="fillet";fillet.body_id=seed.body_id;
    fillet.input_feature_id=seed.feature_id;fillet.generator="FILLET";fillet.pad_length=1;
    for(const auto& output:root.feature_results.back().semantic_outputs)
        if(output.topology_type==PersistentTopologyType::edge&&output.evidence.geometry_type=="LINE"&&std::abs(output.evidence.direction.z)>.9){
            fillet.selections.push_back({output.semantic_ref.feature_id,output.semantic_ref.output_slot,output.semantic_ref.source_ids});break;
        }
    ASSERT_EQ(fillet.selections.size(),1U);
    PartRuntimeStats stats;PartRuntimeOptions options;options.stats=&stats;
    options.base_stage=PartBaseStage{root.geometry_id,true,root.feature_results.front()};
    const auto integrations=detail::volume_integration_calls();
    const auto result=kernel.evaluateProfilePadsWithHistory({fillet},bytes,&seed,options);
    kernel.validateResult(result.geometry_id);
    EXPECT_EQ(detail::volume_integration_calls(),integrations);
    EXPECT_EQ(stats.volume_integrations,0U);
    EXPECT_GT(stats.face_evidence_reused,0U);
    EXPECT_LT(stats.face_evidence_computed,kernel.getTopologySummary(result.geometry_id).face_count);
    for(const auto& output:result.feature_results.back().semantic_outputs){
        EXPECT_FALSE(output.evidence.measure_si.has_value());EXPECT_TRUE(output.evidence.measure_dimension.empty());
        EXPECT_EQ(output.evidence.centroid.x,0);EXPECT_EQ(output.evidence.centroid.y,0);EXPECT_EQ(output.evidence.centroid.z,0);
    }
    const auto first=kernel.tessellate(result.geometry_id,.02,.12);
    EXPECT_EQ(first.timings.reused_faces,0U);
    fillet.pad_length=.8;
    const auto changed=kernel.evaluateProfilePadsWithHistory({fillet},bytes,&seed,options);
    const auto incremental=kernel.tessellate(changed.geometry_id,.02,.12);
    EXPECT_GT(incremental.timings.reused_faces,0U)<<"cold first result backfills unchanged input packets";
    EXPECT_GT(incremental.timings.computed_faces,0U);
    EXPECT_EQ(kernel.serializeBrepr(base),bytes)<<"meshing and failed attempts cannot mutate the input";
    kernel.clear_runtime_cache();
    EXPECT_EQ(make_glb(incremental),make_glb(kernel.tessellate(changed.geometry_id,.02,.12)));
    EXPECT_EQ(detail::volume_integration_calls(),integrations);
    EXPECT_GT(kernel.getVolume(changed.geometry_id),0);
    EXPECT_EQ(detail::volume_integration_calls(),integrations+1)<<"explicit measurement is the sole volume integration";
}

TEST(GeometryExchange, MaterialWitnessRejectsEmptyAndInvertedSolidsWithoutMass) {
    const auto before=detail::volume_integration_calls();
    BRep_Builder builder;TopoDS_Compound empty;builder.MakeCompound(empty);
    EXPECT_FALSE(detail::has_solid_material(empty));
    const auto box=BRepPrimAPI_MakeBox(10,20,.0001).Shape();
    EXPECT_TRUE(detail::has_solid_material(box));
    EXPECT_THROW(detail::has_solid_material(box.Reversed()),std::runtime_error);
    EXPECT_THROW(detail::has_solid_material(box,[]{return true;}),std::runtime_error);
    EXPECT_EQ(detail::volume_integration_calls(),before);
    builder.Add(empty,box);gp_Trsf translation;translation.SetTranslation(gp_Vec(20,0,0));
    BRepBuilderAPI_Transform moved(box,translation,Standard_True);builder.Add(empty,moved.Shape().Reversed());
    std::ostringstream encoded;BRepTools::Write(empty,encoded,Standard_False,Standard_False,TopTools_FormatVersion_CURRENT);
    const auto text=encoded.str();OcctKernel kernel;const auto id=kernel.loadBrepr(std::vector<uint8_t>(text.begin(),text.end()));
    EXPECT_THROW(kernel.validateResult(id),std::runtime_error)<<"each solid member has its own material orientation";
}

TEST(GeometryExchange, MeshReusePreservesColdResultAndIsolatesSource) {
    OcctKernel kernel;
    const auto base=kernel.createBox(20,20,20);
    const auto bytes=kernel.serializeBrepr(base);const auto seed=imported_box_seed(kernel,bytes);
    const auto first=kernel.tessellate(base,.02,.12);
    EXPECT_EQ(first.timings.reused_faces,0U);EXPECT_EQ(first.timings.computed_faces,6U);
    EXPECT_EQ(kernel.loadBrepr(bytes),base);
    const auto warm=kernel.tessellate(base,.02,.12);
    EXPECT_EQ(warm.timings.reused_faces,6U);EXPECT_EQ(make_glb(first),make_glb(warm));
    kernel.unload(base);EXPECT_FALSE(kernel.is_loaded(base));
    EXPECT_EQ(kernel.loadBrepr(bytes),base);
    EXPECT_EQ(kernel.tessellate(base,.02,.12).timings.reused_faces,6U)<<"frozen-root mesh packets do not retain BREP handles";

    ProfilePadSpec cut;cut.feature_id="incremental-cut";cut.body_id=seed.body_id;cut.profile_feature_id="profile";
    cut.input_feature_id=seed.feature_id;cut.body_operation="REMOVE";cut.pad_length=5;
    cut.regions={rectangular_region("hole",5,5,10,10)};
    const auto result=kernel.evaluateProfilePadsWithHistory({cut},bytes,&seed);
    const auto incremental=kernel.tessellate(result.geometry_id,.02,.12);
    EXPECT_GT(incremental.timings.reused_faces,0U);EXPECT_GT(incremental.timings.computed_faces,0U);
    const auto resultBytes=kernel.serializeBrepr(result.geometry_id);
    kernel.clear_runtime_cache();
    const auto cold=kernel.tessellate(result.geometry_id,.02,.12);
    EXPECT_EQ(cold.timings.reused_faces,0U);EXPECT_EQ(make_glb(incremental),make_glb(cold));
    EXPECT_EQ(kernel.serializeBrepr(base),bytes);EXPECT_EQ(kernel.serializeBrepr(result.geometry_id),resultBytes);
    const auto finer=kernel.tessellate(result.geometry_id,.01,.08);
    EXPECT_EQ(finer.timings.reused_faces,0U);
    kernel.clear_runtime_cache();
    EXPECT_THROW(kernel.tessellate(result.geometry_id,.01,.08,true,[]{return false;},[]{return true;}),std::runtime_error);
    EXPECT_EQ(kernel.tessellate(result.geometry_id,.01,.08).timings.reused_faces,0U) << "fresh cancellation cannot admit reusable packets";
}

TEST(GeometryExchange, MeshingCancellationDoesNotReturnPartialGeometry) {
    OcctKernel kernel;
    const auto id=kernel.createBox(20,30,40);
    const auto before=kernel.serializeBrepr(id);
    std::atomic<int> checks{0};
    EXPECT_THROW(kernel.tessellate(id,.02,.12,true,[&]{return ++checks>=2;}),std::runtime_error);
    EXPECT_GE(checks.load(),2);
    EXPECT_EQ(kernel.serializeBrepr(id),before);
    const auto mesh=kernel.tessellate(id,.02,.12);
    EXPECT_GT(mesh.triangles.size(),0U);EXPECT_EQ(mesh.face_ids.size(),mesh.triangles.size());
}

TEST(GeometryExchange, TopologyPropertiesAreLazyAndRevisionLocal) {
    OcctKernel kernel;
    const auto id=kernel.createBox(20,30,40);
    const auto bytes=kernel.serializeBrepr(id);
    bool hit=true;
    EXPECT_THROW(kernel.getTopologyProperties(id,"FACE",7),std::invalid_argument);
    const auto face=kernel.getTopologyProperties(id,"FACE",1,&hit);
    EXPECT_FALSE(hit);EXPECT_EQ(face.face_count,6U);ASSERT_EQ(face.faces.size(),1U);
    EXPECT_TRUE(face.edges.empty());EXPECT_TRUE(face.vertices.empty());
    kernel.getTopologyProperties(id,"FACE",1,&hit);EXPECT_TRUE(hit);
    const auto edge=kernel.getTopologyProperties(id,"EDGE",1,&hit);
    EXPECT_FALSE(hit);ASSERT_EQ(edge.edges.size(),1U);EXPECT_TRUE(edge.faces.empty());
    const auto& full=kernel.getTopology(id);ASSERT_EQ(full.faces.size(),6U);
    EXPECT_EQ(full.faces.front().surface_type,face.faces.front().surface_type);
    EXPECT_EQ(full.faces.front().properties.size(),face.faces.front().properties.size());
    EXPECT_THROW(kernel.getTopologyProperties(id,"FACE",7),std::invalid_argument);
    EXPECT_THROW(kernel.getTopologyProperties(id,"UNKNOWN",1),std::invalid_argument);
    kernel.unload(id);const auto restored=kernel.loadBrepr(bytes);kernel.getTopologyProperties(restored,"FACE",1,&hit);EXPECT_FALSE(hit);
}

TEST(GeometryExchange, ImportedNamingSnapshotAndColdIdentity) {
    OcctKernel kernel;
    const auto bytes = kernel.serializeBrepr(kernel.createBox(20,20,10));
    auto seed = imported_box_seed(kernel,bytes);
    const auto first = kernel.evaluateProfilePadsWithHistory({},bytes,&seed);
    ASSERT_EQ(first.feature_results.size(),1U);
    const auto& root = first.feature_results.front();
    EXPECT_TRUE(root.topology_history_complete);
    EXPECT_EQ(root.semantic_outputs.size(),26U);
    for (const auto& output : root.semantic_outputs) {
        EXPECT_EQ(output.semantic_ref.output_slot,"import.topology");
        EXPECT_FALSE(output.evidence.adjacent.empty());
    }
    OcctKernel cold;
    std::reverse(seed.identities.begin(),seed.identities.end());
    const auto again = cold.evaluateProfilePadsWithHistory({},bytes,&seed);
    for (const auto& output : root.semantic_outputs) {
        const auto& candidates = again.feature_results.front().semantic_outputs;
        const auto found = std::find_if(candidates.begin(),candidates.end(),[&](const auto& other){return other.semantic_ref.source_ids==output.semantic_ref.source_ids;});
        ASSERT_NE(found,candidates.end());
        EXPECT_EQ(found->local_id,output.local_id);
        EXPECT_EQ(found->evidence.evidence_digest,output.evidence.evidence_digest);
    }
    auto broken = seed;
    broken.brep_sha256="wrong";
    EXPECT_THROW(cold.evaluateProfilePadsWithHistory({},bytes,&broken),std::invalid_argument);
    broken=seed;broken.identities.pop_back();
    EXPECT_THROW(cold.evaluateProfilePadsWithHistory({},bytes,&broken),std::invalid_argument);
    broken=seed;broken.identities[0].stable_id=broken.identities[1].stable_id;
    EXPECT_THROW(cold.evaluateProfilePadsWithHistory({},bytes,&broken),std::invalid_argument);
    // Even a geometrically similar symmetric snapshot cannot reuse locator mappings.
    const auto changed = kernel.serializeBrepr(kernel.createBox(20,20,11));
    EXPECT_THROW(cold.evaluateProfilePadsWithHistory({},changed,&seed),std::invalid_argument);
}

TEST(GeometryExchange, ImportedNamingPropagatesThroughBooleanChain) {
    OcctKernel kernel;
    const auto bytes=kernel.serializeBrepr(kernel.createBox(20,20,10));
    const auto seed=imported_box_seed(kernel,bytes);
    ProfilePadSpec add;
    add.feature_id="add";add.body_id="body-main";add.input_feature_id=seed.feature_id;add.profile_feature_id="sketch-add";
    add.regions={rectangular_region("add-region",10,0,30,20)};add.pad_length=10;add.body_operation="ADD";
    ProfilePadSpec cut;
    cut.feature_id="cut";cut.body_id="body-main";cut.input_feature_id="add";cut.profile_feature_id="sketch-cut";
    cut.regions={rectangular_region("cut-region",12,5,18,15)};cut.pad_length=10;cut.body_operation="REMOVE";
    const auto result=kernel.evaluateProfilePadsWithHistory({add,cut},bytes,&seed);
    ASSERT_EQ(result.feature_results.size(),3U);
    for(const auto& feature:result.feature_results) EXPECT_TRUE(feature.topology_history_complete);
    const auto topology=kernel.getTopology(result.geometry_id);
    EXPECT_EQ(result.feature_results.back().semantic_outputs.size(),topology.face_count+topology.edge_count+topology.vertex_count);
    EXPECT_NEAR(kernel.getVolume(result.geometry_id),5400,1e-6);
    EXPECT_TRUE(std::any_of(result.feature_results[1].topology_history.lineage.begin(),result.feature_results[1].topology_history.lineage.end(),[&](const auto& lineage){return std::any_of(lineage.sources.begin(),lineage.sources.end(),[&](const auto& source){return source.feature_id==seed.feature_id;});}));
}

}  // namespace

TEST(GeometryExchange, PatternCutReusesToolAndPreservesMemberNames) {
    OcctKernel kernel;
    ProfilePadSpec base;
    base.feature_id="plate"; base.body_id="body"; base.profile_feature_id="plate-sketch";
    base.regions={rectangular_region("plate-region",-30,-30,30,30)}; base.pad_length=5;
    ProfilePadSpec cut;
    cut.feature_id="hole"; cut.body_id="body"; cut.profile_feature_id="hole-sketch";
    cut.body_operation="REMOVE"; cut.pad_length=5;
    ProfileCurveSpec circle; circle.entity_id="circle"; circle.kind="CIRCLE";circle.center={20,0};circle.radius=2;
    ProfileRegionSpec region;region.id="hole-region";region.outer={"hole-loop",{circle}};cut.regions={region};
    ProfilePadSpec pattern;pattern.feature_id="holes";pattern.body_id="body";pattern.input_feature_id="hole";
    pattern.generator="SOLID_PATTERN";pattern.body_operation="REMOVE";
    pattern.pattern_source_feature_id="hole";pattern.pattern_source_kind="GENERATOR_TOOL";
    std::set<std::string> surviving;
    for (const unsigned count : {6U,8U,4U,1U}) {
        pattern.pattern_placements.clear();
        for (unsigned slot=0;slot<count;++slot) {
            const double angle=2*3.14159265358979323846*slot/count;
            const double c=std::cos(angle),s=std::sin(angle);
            pattern.pattern_placements.push_back({slot,{c,-s,0,0,s,c,0,0,0,0,1,0}});
        }
        const auto result=kernel.evaluateProfilePadsWithHistory({base,cut,pattern});
        EXPECT_NEAR(kernel.getVolume(result.geometry_id),18000-count*3.14159265358979323846*4*5,1e-5);
        ASSERT_TRUE(result.feature_results.back().topology_history_complete);
        const auto topology=kernel.getTopology(result.geometry_id);
        EXPECT_EQ(topology.solid_count,1U);
        std::set<std::string> names;
        for (const auto& output:result.feature_results.back().semantic_outputs)
            if (output.semantic_ref.output_slot.find("MEMBER/1/")==0) names.insert(output.semantic_ref.output_slot);
        if(count==6) {ASSERT_FALSE(names.empty());surviving=names;}
        else if(count>1) { EXPECT_EQ(names,surviving); }
    }
}

}  // namespace occccad::kernel

namespace occccad::kernel {
TEST(GeometryExchange, CrossBodyBooleanUsesFrozenNamedStageAndColdRebuild) {
    OcctKernel kernel;
    ProfilePadSpec base;
    base.feature_id = "base";
    base.body_id = "target";
    base.profile_feature_id = "base-sketch";
    base.regions = {rectangular_region("base-region", 0, 0, 20, 20)};
    base.pad_length = 10;
    auto cutter = base;
    cutter.feature_id = "cutter";
    cutter.body_id = "tool";
    cutter.profile_feature_id = "tool-sketch";
    cutter.regions = {rectangular_region("tool-region", 5, 5, 10, 10)};
    cutter.pad_length = 20;
    auto evaluated = kernel.evaluateProfilePadsWithHistory({cutter});
    BodyToolInput input;
    input.body_id = "tool";
    input.feature_id = "cutter";
    input.geometry_id = evaluated.geometry_id;
    input.brep = kernel.serializeBrepr(evaluated.geometry_id);
    for (const auto& output : evaluated.feature_results.back().semantic_outputs) {
        const auto& ref = output.semantic_ref;
        input.topology.push_back(
            {ref.feature_id, ref.output_slot, ref.source_ids,
             output.topology_type == PersistentTopologyType::face   ? TopologyType::FACE
             : output.topology_type == PersistentTopologyType::edge ? TopologyType::EDGE
                                                                    : TopologyType::VERTEX,
             output.local_id});
    }
    ProfilePadSpec boolean;
    boolean.feature_id = "boolean";
    boolean.body_id = "target";
    boolean.input_feature_id = "base";
    boolean.generator = "BOOLEAN";
    boolean.tools = {input};
    for (const auto& [operation, volume] : std::vector<std::pair<std::string, double>>{
             {"REMOVE", 3750}, {"ADD", 4250}, {"INTERSECT", 250}}) {
        boolean.body_operation = operation;
        const auto result = kernel.evaluateProfilePadsWithHistory({base, boolean});
        EXPECT_NEAR(kernel.getVolume(result.geometry_id), volume, 1e-6);
        const auto& history = result.feature_results.back();
        EXPECT_TRUE(history.topology_history_complete);
        const auto topology = kernel.getTopology(result.geometry_id);
        EXPECT_EQ(history.semantic_outputs.size(),
                  topology.face_count + topology.edge_count + topology.vertex_count);
        OcctKernel cold;
        const auto rebuilt = cold.evaluateProfilePadsWithHistory({base, boolean});
        EXPECT_NEAR(cold.getVolume(rebuilt.geometry_id), volume, 1e-6);
        EXPECT_EQ(history.topology_history.evidence_digest,
                  rebuilt.feature_results.back().topology_history.evidence_digest);
    }
    boolean.tools[0].geometry_id = "wrong";
    EXPECT_THROW(kernel.evaluateProfilePadsWithHistory({base, boolean}), std::invalid_argument);
}

TEST(GeometryExchange, ExtrudeExtentsUseInputBodyAndPreserveNaming) {
    OcctKernel kernel;
    ProfilePadSpec base;
    base.feature_id = "base";
    base.body_id = "body";
    base.profile_feature_id = "sketch";
    base.pad_length = 10;
    base.regions = {rectangular_region("region", 0, 0, 20, 20)};
    for (const auto& mode : std::vector<std::string>{"FINITE", "SYMMETRIC", "TWO_SIDED"}) {
        auto spec = base;
        spec.extent = mode;
        spec.second_length = 5;
        auto result = kernel.evaluateProfilePadsWithHistory({spec});
        EXPECT_NEAR(kernel.getVolume(result.geometry_id), mode == "TWO_SIDED" ? 6000 : 4000, 1e-6);
        EXPECT_TRUE(result.feature_results.back().topology_history_complete);
    }
    auto cut = base;
    cut.feature_id = "cut";
    cut.input_feature_id = "base";
    cut.profile_feature_id = "hole";
    cut.regions = {rectangular_region("hole-region", 5, 5, 10, 10)};
    cut.body_operation = "REMOVE";
    cut.extent = "THROUGH_ALL";
    cut.pad_length = 1;
    cut.plane_origin = {0, 0, 1000};
    cut.plane_normal = {0, 0, 1};
    cut.plane_u_direction = {1, 0, 0};
    auto result = kernel.evaluateProfilePadsWithHistory({base, cut});
    EXPECT_NEAR(kernel.getVolume(result.geometry_id), 3750, 1e-6);
    EXPECT_TRUE(result.feature_results.back().topology_history_complete);
    base.pad_length = 25;
    result = kernel.evaluateProfilePadsWithHistory({base, cut});
    EXPECT_NEAR(kernel.getVolume(result.geometry_id), 9375, 1e-6);
    cut.body_operation = "ADD";
    EXPECT_THROW(kernel.evaluateProfilePadsWithHistory({base, cut}), std::invalid_argument);
}

TEST(GeometryExchange, LocalModifiersUseSemanticInputsAndCompleteHistory) {
    OcctKernel kernel;
    ProfilePadSpec base;
    base.feature_id = "base";
    base.body_id = "body";
    base.profile_feature_id = "sketch";
    base.pad_length = 10;
    base.regions = {rectangular_region("region", 0, 0, 20, 20)};
    const auto initial = kernel.evaluateProfilePadsWithHistory({base});
    const auto pick = [&](const FeatureResult& result, const std::string& prefix) {
        for (const auto& output : result.semantic_outputs)
            if (output.semantic_ref.output_slot.rfind(prefix, 0) == 0) {
                const auto& r = output.semantic_ref;
                return FeatureTopologyRef{r.feature_id, r.output_slot, r.source_ids};
            }
        throw std::runtime_error("test semantic slot missing: " + prefix);
    };
    const auto check = [&](const ProfileEvaluationResult& result) {
        const auto topology = kernel.getTopology(result.geometry_id);
        EXPECT_TRUE(result.feature_results.back().topology_history_complete);
        EXPECT_EQ(result.feature_results.back().semantic_outputs.size(),
                  topology.face_count + topology.edge_count + topology.vertex_count);
        EXPECT_GT(kernel.getVolume(result.geometry_id), 0);
    };
    for (const auto& kind : std::vector<std::string>{"FILLET", "CHAMFER"}) {
        ProfilePadSpec modifier;
        modifier.feature_id = "modify";
        modifier.body_id = "body";
        modifier.input_feature_id = "base";
        modifier.generator = kind;
        modifier.pad_length = 1;
        modifier.selections = {
            pick(initial.feature_results.back(), "VERTICAL_FROM_PROFILE_ENDPOINTS/")};
        const auto result = kernel.evaluateProfilePadsWithHistory({base, modifier});
        check(result);
        EXPECT_LT(kernel.getVolume(result.geometry_id), 4000);
        modifier.selections.front().output_slot = "missing";
        EXPECT_THROW(kernel.evaluateProfilePadsWithHistory({base, modifier}),
                     std::invalid_argument);
    }
    ProfilePadSpec shell;
    shell.feature_id = "shell";
    shell.body_id = "body";
    shell.input_feature_id = "base";
    shell.generator = "SHELL";
    shell.pad_length = 1;
    shell.selections = {pick(initial.feature_results.back(), "END_CAP/")};
    const auto hollow = kernel.evaluateProfilePadsWithHistory({base, shell});
    check(hollow);
    EXPECT_NEAR(kernel.getVolume(hollow.geometry_id), 4000 - 18 * 18 * 9, 1e-5);
    ProfilePadSpec draft;
    draft.feature_id = "draft";
    draft.body_id = "body";
    draft.input_feature_id = "base";
    draft.generator = "DRAFT";
    draft.revolve_angle = 5 * 3.14159265358979323846 / 180;
    draft.neutral_normal = {0, 0, 1};
    for (const auto& output : initial.feature_results.back().semantic_outputs)
        if (output.semantic_ref.output_slot.rfind("SIDE_FROM_PROFILE_EDGE/", 0) == 0) {
            const auto& r = output.semantic_ref;
            draft.selections.push_back({r.feature_id, r.output_slot, r.source_ids});
        }
    const auto tapered = kernel.evaluateProfilePadsWithHistory({base, draft});
    check(tapered);
    EXPECT_LT(kernel.getVolume(tapered.geometry_id), 4000);
    shell.input_feature_id = "draft";
    shell.selections = {pick(tapered.feature_results.back(), "END_CAP/")};
    const auto chain = kernel.evaluateProfilePadsWithHistory({base, draft, shell});
    check(chain);
    EXPECT_LT(kernel.getVolume(chain.geometry_id), kernel.getVolume(tapered.geometry_id));
    shell.pad_length = 1000;
    EXPECT_THROW(kernel.evaluateProfilePadsWithHistory({base, draft, shell}),
                 std::invalid_argument);
}

TEST(GeometryExchange, FilletPreservesUntouchedExtrudeEdges) {
    OcctKernel kernel;
    ProfilePadSpec base;
    base.feature_id = "base";
    base.body_id = "body";
    base.profile_feature_id = "sketch";
    base.pad_length = 20;
    base.regions = {rectangular_region("region", -10, -10, 20, 20)};
    const auto initial = kernel.evaluateProfilePadsWithHistory({base});
    std::vector<SemanticTopologyRef> vertical;
    for (const auto& output : initial.feature_results.back().semantic_outputs)
        if (output.semantic_ref.output_slot.rfind("VERTICAL_FROM_PROFILE_ENDPOINTS/", 0) == 0)
            vertical.push_back(output.semantic_ref);
    ASSERT_EQ(vertical.size(), 4);
    ProfilePadSpec fillet;
    fillet.feature_id = "fillet";
    fillet.body_id = "body";
    fillet.input_feature_id = "base";
    fillet.generator = "FILLET";
    fillet.pad_length = 1;
    fillet.selections = {{vertical[0].feature_id, vertical[0].output_slot, vertical[0].source_ids}};
    const auto result = kernel.evaluateProfilePadsWithHistory({base, fillet});
    const auto& outputs = result.feature_results.back().semantic_outputs;
    for (size_t i = 1; i < vertical.size(); ++i) {
        const auto found = std::find_if(outputs.begin(), outputs.end(), [&](const auto& output) {
            return output.semantic_ref.feature_id == vertical[i].feature_id &&
                   output.semantic_ref.output_slot == vertical[i].output_slot &&
                   output.semantic_ref.source_ids == vertical[i].source_ids;
        });
        EXPECT_NE(found, outputs.end()) << vertical[i].output_slot;

        const auto& lineage = result.feature_results.back().topology_history.lineage;
        const auto history = std::find_if(lineage.begin(), lineage.end(), [&](const auto& item) {
            return item.result.feature_id == vertical[i].feature_id &&
                   item.result.output_slot == vertical[i].output_slot;
        });
        ASSERT_NE(history, lineage.end());
        EXPECT_EQ(history->kind, TopologyLineageKind::unchanged);
    }
}

TEST(GeometryExchange, GearboxPlanePartitionKeepsSignedSides) {
    const auto stock = BRepPrimAPI_MakeBox(80, 60, 30).Solid();
    const auto volume = [](const TopoDS_Shape& shape) {
        GProp_GProps props;
        BRepGProp::VolumeProperties(shape, props);
        return props.Mass();
    };
    for (const auto x : {25., 35.}) {
        const auto split = occccad::kernel::detail::partition_solid(stock, gp_Pln(gp_Pnt(x,0,0),gp_Dir(1,0,0)));
        ASSERT_FALSE(split.history.IsNull());
        EXPECT_NEAR(volume(split.positive), (80.-x)*60.*30., 1e-6);
        EXPECT_NEAR(volume(split.negative), x*60.*30., 1e-6);
        EXPECT_EQ(BRepClass3d_SolidClassifier(split.positive, gp_Pnt(70,30,15),1e-7).State(), TopAbs_IN);
        EXPECT_EQ(BRepClass3d_SolidClassifier(split.negative, gp_Pnt(70,30,15),1e-7).State(), TopAbs_OUT);
        TopTools_IndexedMapOfShape pos, neg;
        TopExp::MapShapes(split.positive, TopAbs_FACE, pos);
        TopExp::MapShapes(split.negative, TopAbs_FACE, neg);
        int shared = 0;
        for (int i = 1; i <= pos.Extent(); ++i) if (neg.Contains(pos(i))) ++shared;
        EXPECT_EQ(shared, 1);
    }
    for (double x : {80., 90.})
        EXPECT_THROW(occccad::kernel::detail::partition_solid(stock, gp_Pln(gp_Pnt(x,0,0),gp_Dir(1,0,0))),std::invalid_argument);
    EXPECT_NEAR(volume(stock), 144000., 1e-6);
}

TEST(GeometryExchange, FaceChamferIncludesInnerAndOuterWires) {
    OcctKernel kernel;
    ProfilePadSpec base;
    base.feature_id = "base"; base.body_id = "body"; base.profile_feature_id = "sketch";
    base.pad_length = 10;
    auto region = rectangular_region("plate", -10, -10, 10, 10);
    ProfileCurveSpec bore; bore.entity_id = "bore"; bore.kind = "CIRCLE"; bore.radius = 2; bore.reversed = true;
    region.holes = {{"bore-loop", {bore}}};
    base.regions = {region};
    const auto stock = kernel.evaluateProfilePadsWithHistory({base});
    ProfilePadSpec chamfer;
    chamfer.feature_id = "chamfer"; chamfer.body_id = base.body_id;
    chamfer.input_feature_id = base.feature_id; chamfer.generator = "CHAMFER"; chamfer.pad_length = 1;
    for (const auto& output : stock.feature_results.back().semantic_outputs) {
        const auto& r = output.semantic_ref;
        if (r.output_slot.rfind("END_CAP/", 0) == 0)
            chamfer.selections.push_back({r.feature_id,r.output_slot,r.source_ids});
    }
    ASSERT_EQ(chamfer.selections.size(), 1);
    for (double depth : {1., 2.}) {
        if (depth == 2.) { chamfer.chamfer_mode = "TWO_DISTANCES"; chamfer.second_length = depth; }
        const auto result = kernel.evaluateProfilePadsWithHistory({base,chamfer});
        // Cross-sections shrink at the exterior and enlarge at the bore mouth.
        const double removed = depth * (40. - 4./3. + std::acos(-1.)*(2. + 1./3.));
        EXPECT_NEAR(kernel.getVolume(stock.geometry_id)-kernel.getVolume(result.geometry_id), removed, 1e-5);
    }
}

TEST(GeometryExchange, ChamferedTrihedralCornerFillets) {
    const auto readShape = [](const std::vector<uint8_t>& bytes) {
        std::istringstream stream(std::string(bytes.begin(), bytes.end()));
        BRep_Builder builder;
        TopoDS_Shape shape;
        BRepTools::Read(shape, stream, builder);
        return shape;
    };
    const auto volume = [](const TopoDS_Shape& shape) {
        GProp_GProps props;
        BRepGProp::VolumeProperties(shape, props);
        return props.Mass();
    };
    // Rotate the entire construction: the special corner is a topology/support
    // relation, never a world-axis or coordinate-based identity in production.
    for (int pose = 0; pose < 3; ++pose) {
        SCOPED_TRACE(pose);
        OcctKernel kernel;
        ProfilePadSpec base;
        base.feature_id = "base";
        base.body_id = "body";
        base.profile_feature_id = "sketch";
        base.pad_length = 40;
        base.regions = {rectangular_region("region", 0, 0, 20, 30)};
        gp_Dir u(1, 0, 0), n(0, 0, 1);
        gp_Pnt origin(0, 0, 0);
        if (pose == 1) { u = gp_Dir(0, 1, 0); n = gp_Dir(-1, 0, 0); origin = gp_Pnt(7, -11, 5); }
        if (pose == 2) { u = gp_Dir(1, 1, 0); n = gp_Dir(-1, 1, 2); origin = gp_Pnt(7, -11, 5); }
        const gp_Dir v = n.Crossed(u);
        base.plane_origin = {origin.X(), origin.Y(), origin.Z()};
        base.plane_u_direction = {u.X(), u.Y(), u.Z()};
        base.plane_normal = {n.X(), n.Y(), n.Z()};
        const auto local = [&](const Vec3& point) {
            const gp_Vec delta(origin, gp_Pnt(point.x, point.y, point.z));
            return Vec3{delta.Dot(gp_Vec(u)), delta.Dot(gp_Vec(v)), delta.Dot(gp_Vec(n))};
        };
        const auto initial = kernel.evaluateProfilePadsWithHistory({base});
        const auto initialTopology = kernel.tessellate(initial.geometry_id);
        ProfilePadSpec chamfer;
        chamfer.feature_id = "chamfer";
        chamfer.body_id = "body";
        chamfer.input_feature_id = "base";
        chamfer.generator = "CHAMFER";
        chamfer.pad_length = 1;
        for (const auto& output : initial.feature_results.back().semantic_outputs) {
            if (output.topology_type != PersistentTopologyType::edge) continue;
            const auto it = std::find_if(initialTopology.edges.begin(), initialTopology.edges.end(), [&](const auto& e) { return e.local_id == output.local_id; });
            if (it != initialTopology.edges.end() && it->points.size() > 1 &&
                std::all_of(it->points.begin(), it->points.end(), [&](const auto& point) { const auto p = local(point); return std::abs(p.x) < 1e-7 && std::abs(p.y) < 1e-7; })) {
                const auto& r = output.semantic_ref;
                chamfer.selections.push_back({r.feature_id, r.output_slot, r.source_ids});
            }
        }
        ASSERT_EQ(chamfer.selections.size(), 1);
        const auto beveled = kernel.evaluateProfilePadsWithHistory({base, chamfer});
        const auto inputBytes = kernel.serializeBrepr(beveled.geometry_id);
        const auto bevelShape = readShape(inputBytes);
        const auto topology = kernel.tessellate(beveled.geometry_id);
        ProfilePadSpec fillet;
        fillet.feature_id = "fillet";
        fillet.body_id = "body";
        fillet.input_feature_id = "chamfer";
        fillet.generator = "FILLET";
        for (const auto& output : beveled.feature_results.back().semantic_outputs) {
            if (output.topology_type != PersistentTopologyType::edge) continue;
            const auto it = std::find_if(topology.edges.begin(), topology.edges.end(), [&](const auto& e) { return e.local_id == output.local_id; });
            if (it != topology.edges.end() && it->points.size() > 1 &&
                std::all_of(it->points.begin(), it->points.end(), [&](const auto& p) { return std::abs(local(p).z) < 1e-7; }) &&
                (std::all_of(it->points.begin(), it->points.end(), [&](const auto& p) { return std::abs(local(p).x) < 1e-7; }) ||
                 std::all_of(it->points.begin(), it->points.end(), [&](const auto& p) { return std::abs(local(p).y) < 1e-7; }))) {
                const auto& r = output.semantic_ref;
                fillet.selections.push_back({r.feature_id, r.output_slot, r.source_ids});
            }
        }
        ASSERT_EQ(fillet.selections.size(), 2);
        for (double radius : {0.5, 1.0, 1.01, 1.5, 2.0, 5.0}) {
            SCOPED_TRACE(radius);
            fillet.pad_length = radius;
            const auto result = kernel.evaluateProfilePadsWithHistory({base, chamfer, fillet});
            const auto shape = readShape(kernel.serializeBrepr(result.geometry_id));
            EXPECT_TRUE(BRepCheck_Analyzer(shape).IsValid());
            EXPECT_TRUE(result.feature_results.back().topology_history_complete);
            // Independent OCCT reference: round the un-beveled box in one
            // operation, then clip by the original beveled solid.
            const auto box = BRepPrimAPI_MakeBox(20, 30, 40).Shape();
            BRepFilletAPI_MakeFillet reference(box);
            TopTools_IndexedMapOfShape boxEdges;
            TopExp::MapShapes(box, TopAbs_EDGE, boxEdges);
            for (int e = 1; e <= boxEdges.Extent(); ++e) {
                bool x0 = true, y0 = true, z0 = true;
                for (TopExp_Explorer vertices(boxEdges(e), TopAbs_VERTEX); vertices.More(); vertices.Next()) {
                    const auto p = BRep_Tool::Pnt(TopoDS::Vertex(vertices.Current()));
                    x0 &= std::abs(p.X()) < 1e-7;
                    y0 &= std::abs(p.Y()) < 1e-7;
                    z0 &= std::abs(p.Z()) < 1e-7;
                }
                if (z0 && (x0 || y0)) reference.Add(radius, TopoDS::Edge(boxEdges(e)));
            }
            reference.Build();
            ASSERT_TRUE(reference.IsDone());
            gp_Trsf transform;
            transform.SetValues(u.X(), v.X(), n.X(), origin.X(), u.Y(), v.Y(), n.Y(), origin.Y(), u.Z(), v.Z(), n.Z(), origin.Z());
            BRepAlgoAPI_Common clipped(BRepBuilderAPI_Transform(reference.Shape(), transform, true).Shape(), bevelShape);
            ASSERT_TRUE(clipped.IsDone());
            EXPECT_NEAR(kernel.getVolume(result.geometry_id), volume(clipped.Shape()), 1e-5);
            for (bool reverse : {false, true}) {
                BRepAlgoAPI_Cut difference(reverse ? shape : clipped.Shape(), reverse ? clipped.Shape() : shape);
                ASSERT_TRUE(difference.IsDone());
                EXPECT_NEAR(volume(difference.Shape()), 0, 1e-6);
            }
            TopTools_IndexedMapOfShape faces;
            TopExp::MapShapes(shape, TopAbs_FACE, faces);
            int cylinders = 0;
            for (int f = 1; f <= faces.Extent(); ++f) {
                const BRepAdaptor_Surface surface(TopoDS::Face(faces(f)));
                if (surface.GetType() == GeomAbs_Cylinder) {
                    ++cylinders;
                    EXPECT_NEAR(surface.Cylinder().Radius(), radius, 1e-8);
                } else EXPECT_EQ(surface.GetType(), GeomAbs_Plane);
            }
            EXPECT_EQ(cylinders, 2);
            const auto mesh = kernel.tessellate(result.geometry_id, 0.01, 0.1);
            ASSERT_FALSE(mesh.triangles.empty());
            EXPECT_FALSE(make_glb(mesh).empty());
            std::set<uint32_t> meshedFaces(mesh.face_ids.begin(), mesh.face_ids.end());
            EXPECT_EQ(meshedFaces.size(), static_cast<size_t>(faces.Extent()));
            double meshVolume = 0;
            for (const auto& p : mesh.vertices) EXPECT_TRUE(std::isfinite(p.x) && std::isfinite(p.y) && std::isfinite(p.z));
            for (const auto& triangle : mesh.triangles) {
                const auto a = local(mesh.vertices.at(triangle.v0));
                const auto b = local(mesh.vertices.at(triangle.v1));
                const auto c = local(mesh.vertices.at(triangle.v2));
                const gp_Vec ab(b.x-a.x, b.y-a.y, b.z-a.z), ac(c.x-a.x, c.y-a.y, c.z-a.z);
                EXPECT_GT(ab.Crossed(ac).Magnitude(), 1e-12);
                meshVolume += gp_Vec(a.x,a.y,a.z).Dot(gp_Vec(b.x,b.y,b.z).Crossed(gp_Vec(c.x,c.y,c.z))) / 6;
            }
            EXPECT_NEAR(meshVolume, kernel.getVolume(result.geometry_id), 0.5);
            OcctKernel cold;
            auto reversed = fillet;
            std::reverse(reversed.selections.begin(), reversed.selections.end());
            const auto repeated = cold.evaluateProfilePadsWithHistory({base, chamfer, reversed});
            EXPECT_EQ(result.feature_results.back().topology_history.evidence_digest, repeated.feature_results.back().topology_history.evidence_digest);
            EXPECT_EQ(inputBytes, kernel.serializeBrepr(beveled.geometry_id));
        }
        fillet.pad_length = 1000;
        EXPECT_THROW(kernel.evaluateProfilePadsWithHistory({base, chamfer, fillet}), std::invalid_argument);
    }
}

TEST(GeometryExchange, ChamferedBoxBottomFilletsAndInwardShell) {
    OcctKernel kernel;
    ProfilePadSpec base;
    base.feature_id = "base";
    base.body_id = "body";
    base.profile_feature_id = "sketch";
    base.pad_length = 40;
    base.regions = {rectangular_region("region", 0, 0, 20, 30)};
    const auto initial = kernel.evaluateProfilePadsWithHistory({base});
    ProfilePadSpec chamfer;
    chamfer.feature_id = "chamfer";
    chamfer.body_id = "body";
    chamfer.input_feature_id = "base";
    chamfer.generator = "CHAMFER";
    chamfer.pad_length = 2;
    for (const auto& output : initial.feature_results.back().semantic_outputs) {
        const auto& r = output.semantic_ref;
        if (r.output_slot.rfind("VERTICAL_FROM_PROFILE_ENDPOINTS/", 0) == 0)
            chamfer.selections.push_back({r.feature_id, r.output_slot, r.source_ids});
    }
    ASSERT_EQ(chamfer.selections.size(), 4);
    const auto beveled = kernel.evaluateProfilePadsWithHistory({base, chamfer});
    const auto topology = kernel.tessellate(beveled.geometry_id);
    ProfilePadSpec fillet;
    fillet.feature_id = "fillet";
    fillet.body_id = "body";
    fillet.input_feature_id = "chamfer";
    fillet.generator = "FILLET";
    fillet.pad_length = 1;
    ProfilePadSpec shell = fillet;
    shell.feature_id = "shell";
    shell.generator = "SHELL";
    shell.pad_length = 1;
    for (const auto& output : beveled.feature_results.back().semantic_outputs) {
        const auto& r = output.semantic_ref;
        if (output.topology_type == PersistentTopologyType::edge) {
            const auto it = std::find_if(topology.edges.begin(), topology.edges.end(), [&](const auto& e) { return e.local_id == output.local_id; });
            if (it != topology.edges.end() && it->points.size() > 1 &&
                std::all_of(it->points.begin(), it->points.end(), [](const auto& v) { return std::abs(v.z) < 1e-7; }))
                fillet.selections.push_back({r.feature_id, r.output_slot, r.source_ids});
        }
        if (r.output_slot.rfind("END_CAP/", 0) == 0)
            shell.selections.push_back({r.feature_id, r.output_slot, r.source_ids});
    }
    ASSERT_GE(fillet.selections.size(), 4);
    for (size_t count = 1; count <= fillet.selections.size(); ++count) {
        auto subset = fillet;
        subset.selections.resize(count);
        SCOPED_TRACE(count);
        ProfileEvaluationResult result;
        EXPECT_NO_THROW(result = kernel.evaluateProfilePadsWithHistory({base, chamfer, subset}));
        if (result.geometry_id.empty()) continue;
        EXPECT_LT(kernel.getVolume(result.geometry_id), kernel.getVolume(beveled.geometry_id));
        EXPECT_TRUE(result.feature_results.back().topology_history_complete);
    }
    ASSERT_EQ(shell.selections.size(), 1);
    const auto hollow = kernel.evaluateProfilePadsWithHistory({base, chamfer, shell});
    EXPECT_LT(kernel.getVolume(hollow.geometry_id), kernel.getVolume(beveled.geometry_id));
    EXPECT_GT(kernel.getVolume(hollow.geometry_id), 0);
    EXPECT_TRUE(hollow.feature_results.back().topology_history_complete);
    // The inward cavity remains valid when its offset erases a small bevel.
    chamfer.pad_length = 0.5;
    const auto smallBevel = kernel.evaluateProfilePadsWithHistory({base, chamfer});
    shell.selections.clear();
    for (const auto& output : smallBevel.feature_results.back().semantic_outputs) {
        const auto& r = output.semantic_ref;
        if (r.output_slot.rfind("END_CAP/",0) == 0) shell.selections.push_back({r.feature_id,r.output_slot,r.source_ids});
    }
    const auto smallHollow = kernel.evaluateProfilePadsWithHistory({base, chamfer, shell});
    EXPECT_NEAR(kernel.getVolume(smallHollow.geometry_id), 23980 - 18*28*39, 1e-5);
    EXPECT_TRUE(smallHollow.feature_results.back().topology_history_complete);
    const auto repeated = kernel.evaluateProfilePadsWithHistory({base, chamfer, shell});
    EXPECT_EQ(smallHollow.feature_results.back().topology_history.evidence_digest, repeated.feature_results.back().topology_history.evidence_digest);
    shell.pad_length = 1000;
    EXPECT_THROW(kernel.evaluateProfilePadsWithHistory({base,chamfer,shell}), std::invalid_argument);
}

TEST(GeometryExchange, LoftOrderedSectionsHaveHistoryAndSurviveBooleanAndChamfer) {
    OcctKernel kernel;
    ProfilePadSpec loft;
    loft.feature_id = "loft";
    loft.body_id = "body";
    loft.generator = "LOFT";
    for (int i = 0; i < 3; ++i) {
        LoftSectionSpec section;
        section.sketch_id = "section-" + std::to_string(i);
        section.region = rectangular_region(section.sketch_id, 0, 0, 20, 20);
        section.origin = {0, 0, 10.0 * i};
        section.normal = {0, 0, 1};
        section.u_direction = {1, 0, 0};
        loft.sections.push_back(section);
    }
    for (bool ruled : {true, false}) {
        loft.ruled = ruled;
        const auto solid = kernel.evaluateProfilePadsWithHistory({loft});
        EXPECT_NEAR(kernel.getVolume(solid.geometry_id), 8000, 1e-5);
        const auto topo = kernel.getTopology(solid.geometry_id);
        EXPECT_TRUE(solid.feature_results.back().topology_history_complete);
        EXPECT_EQ(solid.feature_results.back().semantic_outputs.size(),
                  topo.face_count + topo.edge_count + topo.vertex_count);
        ProfilePadSpec cut;
        cut.feature_id = "cut";
        cut.body_id = "body";
        cut.input_feature_id = "loft";
        cut.profile_feature_id = "hole";
        cut.regions = {rectangular_region("hole-region", 5, 5, 10, 10)};
        cut.pad_length = 25;
        cut.body_operation = "REMOVE";
        const auto bored = kernel.evaluateProfilePadsWithHistory({loft, cut});
        EXPECT_NEAR(kernel.getVolume(bored.geometry_id), 7500, 1e-5);
        ProfilePadSpec chamfer;
        chamfer.feature_id = "chamfer";
        chamfer.body_id = "body";
        chamfer.input_feature_id = "cut";
        chamfer.generator = "CHAMFER";
        chamfer.pad_length = 2;
        for (const auto& output : bored.feature_results.back().semantic_outputs)
            if (output.topology_type == PersistentTopologyType::edge &&
                output.evidence.geometry_type == "LINE") {
                const auto& r = output.semantic_ref;
                chamfer.selections = {{r.feature_id, r.output_slot, r.source_ids}};
                break;
            }
        const auto finished = kernel.evaluateProfilePadsWithHistory({loft, cut, chamfer});
        EXPECT_TRUE(finished.feature_results.back().topology_history_complete);
        EXPECT_LT(kernel.getVolume(finished.geometry_id), 7500);
    }
}

TEST(GeometryExchange, LoftTaperedSectionsRespectStoredSeams) {
    OcctKernel kernel;
    ProfilePadSpec loft;
    loft.feature_id = "loft";
    loft.body_id = "body";
    loft.generator = "LOFT";
    for (int i = 0; i < 2; ++i) {
        LoftSectionSpec section;
        section.sketch_id = "section-" + std::to_string(i);
        section.region = rectangular_region(section.sketch_id, i * 5, i * 5, 20 - i * 5, 20 - i * 5);
        section.seam_entity_id = section.region.outer.curves.front().entity_id;
        // Profile traversal may start elsewhere; the stored seam is authoritative.
        auto& curves = section.region.outer.curves;
        std::rotate(curves.begin(), curves.begin() + i + 1, curves.end());
        section.origin = {0, 0, i * 20.0};
        section.normal = {0, 0, 1};
        section.u_direction = {1, 0, 0};
        loft.sections.push_back(section);
    }
    for (bool ruled : {true, false}) {
        loft.ruled = ruled;
        const auto result = kernel.evaluateProfilePadsWithHistory({loft});
        EXPECT_NEAR(kernel.getVolume(result.geometry_id), 14000.0 / 3.0, 1e-5);
        EXPECT_TRUE(result.feature_results.back().topology_history_complete);
    }
    loft.sections.back().seam_entity_id = "removed-edge";
    EXPECT_THROW(kernel.evaluateProfilePadsWithHistory({loft}), std::invalid_argument);
}

TEST(GeometryExchange, ShellOpeningDirectionAndInvalidThickness) {
    OcctKernel kernel;
    ProfilePadSpec base;
    base.feature_id="base"; base.body_id="body"; base.profile_feature_id="rectangle";
    base.pad_length=40; base.regions={rectangular_region("region",-15,-15,15,15)};
    const auto upstream=kernel.evaluateProfilePadsWithHistory({base});
    const auto unchanged=kernel.serializeBrepr(upstream.geometry_id);
    for (const bool outward : {false,true}) for (const bool both : {false,true}) {
        SCOPED_TRACE(outward);
        SCOPED_TRACE(both);
        ProfilePadSpec shell;
        shell.feature_id="shell"; shell.body_id="body"; shell.input_feature_id="base";
        shell.generator="SHELL"; shell.pad_length=1; shell.reversed=outward;
        for (const auto& output : upstream.feature_results.back().semantic_outputs) {
            const auto& r=output.semantic_ref;
            if (r.output_slot.rfind("END_CAP/",0)==0 || (both&&r.output_slot.rfind("START_CAP/",0)==0))
                shell.selections.push_back({r.feature_id,r.output_slot,r.source_ids});
        }
        ASSERT_EQ(shell.selections.size(),both?2U:1U);
        const auto result=kernel.evaluateProfilePadsWithHistory({base,shell});
        const double expected=outward?(both?4960:5984):(both?4640:5424);
        EXPECT_NEAR(kernel.getVolume(result.geometry_id),expected,1e-5);
        EXPECT_EQ(kernel.getTopology(result.geometry_id).solid_count,1);
        EXPECT_TRUE(result.feature_results.back().topology_history_complete);
        EXPECT_EQ(unchanged,kernel.serializeBrepr(upstream.geometry_id));
        std::reverse(shell.selections.begin(),shell.selections.end());
        OcctKernel cold;
        const auto repeated=cold.evaluateProfilePadsWithHistory({base,shell});
        EXPECT_EQ(result.feature_results.back().topology_history.evidence_digest,
                  repeated.feature_results.back().topology_history.evidence_digest);
        shell.pad_length=0;
        EXPECT_THROW(kernel.evaluateProfilePadsWithHistory({base,shell}),std::invalid_argument);
        shell.pad_length=-1;
        EXPECT_THROW(kernel.evaluateProfilePadsWithHistory({base,shell}),std::invalid_argument);
        shell.pad_length=1; shell.selections.clear();
        EXPECT_THROW(kernel.evaluateProfilePadsWithHistory({base,shell}),std::invalid_argument);
    }
}

void check_shell_chain(OcctKernel& kernel, std::vector<ProfilePadSpec> chain, const std::string& cap, std::vector<double> thicknesses = {0.5,1.0,2.0}, double height = 40, const gp_Trsf& frame = gp_Trsf()) {
    const auto solid = kernel.evaluateProfilePadsWithHistory(chain);
    ProfilePadSpec shell;
    shell.feature_id = "shell"; shell.body_id = "body"; shell.generator = "SHELL";
    shell.input_feature_id = chain.back().feature_id;
    for (const auto& output : solid.feature_results.back().semantic_outputs) {
        const auto& r = output.semantic_ref;
        if (r.output_slot.rfind(cap, 0) == 0) shell.selections.push_back({r.feature_id,r.output_slot,r.source_ids});
    }
    ASSERT_EQ(shell.selections.size(), 1);
    const auto originalBytes = kernel.serializeBrepr(solid.geometry_id);
    const auto readShape = [](const std::vector<uint8_t>& bytes) {
        BRep_Builder builder; TopoDS_Shape shape;
        std::istringstream stream(std::string(bytes.begin(), bytes.end()));
        BRepTools::Read(shape, stream, builder);
        return shape;
    };
    const auto original = readShape(originalBytes);
    double inputTolerance = 0;
    for (TopExp_Explorer vertices(original,TopAbs_VERTEX); vertices.More(); vertices.Next())
        inputTolerance = std::max(inputTolerance,BRep_Tool::Tolerance(TopoDS::Vertex(vertices.Current())));
    for (TopExp_Explorer edges(original,TopAbs_EDGE); edges.More(); edges.Next())
        inputTolerance=std::max(inputTolerance,BRep_Tool::Tolerance(TopoDS::Edge(edges.Current())));
    const double toleranceLimit=std::max(1e-5,inputTolerance*1.01);
    SCOPED_TRACE("upstream vertex tolerance " + std::to_string(inputTolerance));
    for (double thickness : thicknesses) {
        SCOPED_TRACE(thickness);
        shell.pad_length = thickness;
        auto input = chain; input.push_back(shell);
        ProfileEvaluationResult result;
        EXPECT_NO_THROW(result = kernel.evaluateProfilePadsWithHistory(input));
        if (result.geometry_id.empty()) continue;
        EXPECT_GT(kernel.getVolume(result.geometry_id), 0);
        EXPECT_LT(kernel.getVolume(result.geometry_id), kernel.getVolume(solid.geometry_id));
        EXPECT_TRUE(result.feature_results.back().topology_history_complete);
        const auto shape = readShape(kernel.serializeBrepr(result.geometry_id));
        EXPECT_TRUE(BRepCheck_Analyzer(shape).IsValid());
        for (TopExp_Explorer vertices(shape,TopAbs_VERTEX); vertices.More(); vertices.Next()) {
            EXPECT_LT(BRep_Tool::Tolerance(TopoDS::Vertex(vertices.Current())),thickness*1e-3);
            EXPECT_LE(BRep_Tool::Tolerance(TopoDS::Vertex(vertices.Current())),toleranceLimit);
        }
        for (TopExp_Explorer faces(shape,TopAbs_FACE); faces.More(); faces.Next())
            for (TopExp_Explorer edges(faces.Current(),TopAbs_EDGE); edges.More(); edges.Next()) {
                const auto edge=TopoDS::Edge(edges.Current());
                EXPECT_LE(BRep_Tool::Tolerance(edge),toleranceLimit);
                if (BRep_Tool::Degenerated(edge)) continue;
                BRepLib_CheckCurveOnSurface check(edge,TopoDS::Face(faces.Current())); check.Perform();
                ASSERT_TRUE(check.IsDone());
                EXPECT_LE(check.MaxDistance(),toleranceLimit);
                TopoDS_Vertex first,last;TopExp::Vertices(TopoDS::Edge(edge.Oriented(TopAbs_FORWARD)),first,last);
                BRepAdaptor_Curve curve(edge);
                for(const auto& end:{std::make_pair(first,curve.FirstParameter()),std::make_pair(last,curve.LastParameter())}) {
                    ASSERT_FALSE(end.first.IsNull());
                    const auto distance=BRep_Tool::Pnt(end.first).Distance(curve.Value(end.second));
                    EXPECT_LE(distance,toleranceLimit);
                    EXPECT_LE(distance,BRep_Tool::Tolerance(end.first)*1.001+1e-12);
                }
            }
        EXPECT_EQ(kernel.getTopology(result.geometry_id).solid_count, 1);
        // The opening stays open, the base has the requested thickness,
        // and material immediately beyond the inner wall is absent.
        const auto state = [&](const gp_Pnt& p) { return BRepClass3d_SolidClassifier(shape, p, 1e-6).State(); };
        // No wall may cross a support plane outside the planar opening.
        // The intersection catches a narrow lip which a center probe misses.
        gp_Pln above(gp_Pnt(0,0,height + toleranceLimit*4), gp_Dir(0,0,1));
        above.Transform(frame);
        BRepAlgoAPI_Section outside(shape, above);
        ASSERT_TRUE(outside.IsDone());
        EXPECT_FALSE(TopExp_Explorer(outside.Shape(),TopAbs_EDGE).More());
        EXPECT_EQ(state(gp_Pnt(0,0,height-thickness*0.1).Transformed(frame)), TopAbs_OUT);
        EXPECT_EQ(state(gp_Pnt(0,0,thickness*0.5).Transformed(frame)), TopAbs_IN);
        EXPECT_EQ(state(gp_Pnt(0,0,thickness*1.5).Transformed(frame)), TopAbs_OUT);
        int checked = 0;
        for (TopExp_Explorer faces(original, TopAbs_FACE); faces.More(); faces.Next()) {
            const auto face = TopoDS::Face(faces.Current());
            double u0,v0,u1,v1;
            BRepTools::UVBounds(face,u0,u1,v0,v1);
            BRepAdaptor_Surface surface(face);
            for (const double fu : {.25,.5,.75}) for (const double fv : {.25,.5,.75}) {
            const double u=u0+(u1-u0)*fu,v=v0+(v1-v0)*fv;
            if (BRepClass_FaceClassifier(face,gp_Pnt2d(u,v),1e-7).State()!=TopAbs_IN) continue;
            gp_Pnt point; gp_Vec du,dv;
            surface.D1(u,v,point,du,dv);
            if (point.Transformed(frame.Inverted()).Z() > height-1e-6 || du.Crossed(dv).Magnitude() < 1e-9) continue;
            bool nearEdge = false;
            const auto vertex = BRepBuilderAPI_MakeVertex(point).Vertex();
            for (TopExp_Explorer edges(face,TopAbs_EDGE); edges.More(); edges.Next()) {
                BRepExtrema_DistShapeShape distance(vertex,edges.Current());
                if (!distance.IsDone() || distance.Value() < 3*thickness) nearEdge=true;
            }
            if (nearEdge) continue;
            gp_Vec normal(gp_Dir(du.Crossed(dv)));
            if (face.Orientation() == TopAbs_REVERSED) normal.Reverse();
            EXPECT_EQ(state(point.Translated(normal*(-0.5*thickness))),TopAbs_IN);
            EXPECT_EQ(state(point.Translated(normal*(-1.5*thickness))),TopAbs_OUT);
            ++checked;
            }
        }
        EXPECT_GE(checked, 2);
        const auto mesh = kernel.tessellate(result.geometry_id);
        ASSERT_FALSE(mesh.triangles.empty());
        const std::set<uint32_t> rendered(mesh.face_ids.begin(),mesh.face_ids.end());
        EXPECT_EQ(rendered.size(),kernel.getTopology(result.geometry_id).face_count);
        EXPECT_FALSE(make_glb(mesh).empty());
        for (const auto& p : mesh.vertices) EXPECT_TRUE(std::isfinite(p.x) && std::isfinite(p.y) && std::isfinite(p.z));
        EXPECT_EQ(originalBytes,kernel.serializeBrepr(solid.geometry_id));
        if (thickness <= 1 && !chain.front().ruled && chain.size() < 3) {
            OcctKernel cold;
            const auto repeated=cold.evaluateProfilePadsWithHistory(input);
            EXPECT_EQ(result.feature_results.back().topology_history.evidence_digest,repeated.feature_results.back().topology_history.evidence_digest);
        }
    }
}

TEST(GeometryExchange, ShellAfterChamferAndCornerFillets) {
    OcctKernel kernel;
    ProfilePadSpec base;
    base.feature_id = "base"; base.body_id = "body"; base.profile_feature_id = "sketch";
    base.pad_length = 40; base.regions = {rectangular_region("region", -15,-15,15,15)};
    const auto initial = kernel.evaluateProfilePadsWithHistory({base});
    ProfilePadSpec modifier;
    modifier.feature_id="modifier"; modifier.body_id="body"; modifier.input_feature_id="base";
    modifier.generator="CHAMFER"; modifier.pad_length=8;
    for (const auto& output : initial.feature_results.back().semantic_outputs) {
        const auto& r=output.semantic_ref;
        if (r.output_slot.rfind("VERTICAL_FROM_PROFILE_ENDPOINTS/",0)==0)
            modifier.selections.push_back({r.feature_id,r.output_slot,r.source_ids});
    }
    const auto beveled = kernel.evaluateProfilePadsWithHistory({base,modifier});
    const auto topology = kernel.tessellate(beveled.geometry_id);
    ProfilePadSpec rounding;
    rounding.feature_id = "rounding"; rounding.body_id = "body"; rounding.input_feature_id = modifier.feature_id;
    rounding.generator = "FILLET"; rounding.pad_length = 5;
    for (const auto& output : beveled.feature_results.back().semantic_outputs) {
        if (output.topology_type != PersistentTopologyType::edge) continue;
        const auto it=std::find_if(topology.edges.begin(),topology.edges.end(),[&](const auto& e){return e.local_id==output.local_id;});
        if (it==topology.edges.end() || it->points.size()<2) continue;
        bool bottom=true,x=true,y=true;
        for (const auto& point : it->points) {
            bottom &= std::abs(point.z)<1e-7; x &= std::abs(point.x+15)<1e-7; y &= std::abs(point.y+15)<1e-7;
        }
        if (bottom && (x || y)) { const auto& r=output.semantic_ref; rounding.selections.push_back({r.feature_id,r.output_slot,r.source_ids}); }
    }
    ASSERT_EQ(rounding.selections.size(),2);
    SCOPED_TRACE("large chamfer followed by corner fillets");
    check_shell_chain(kernel, {base,modifier,rounding},"END_CAP/",{1.0});
}

TEST(GeometryExchange, ShellAfterLargeModifiersAndMixedLoft) {
    OSD_Parallel::SetUseOcctThreads(Standard_True);
    OSD_ThreadPool::DefaultPool(4)->SetNbDefaultThreadsToLaunch(4);
    OcctKernel kernel;
    ProfilePadSpec base;
    base.feature_id = "base"; base.body_id = "body"; base.profile_feature_id = "sketch";
    base.pad_length = 40; base.regions = {rectangular_region("region", -15,-15,15,15)};
    const auto initial = kernel.evaluateProfilePadsWithHistory({base});
    for (bool allEdges : {false, true}) for (const std::string generator : {"CHAMFER", "FILLET"}) {
        SCOPED_TRACE(allEdges);
        SCOPED_TRACE(generator);
        ProfilePadSpec modifier;
        modifier.feature_id = "modifier"; modifier.body_id = "body"; modifier.input_feature_id = "base";
        modifier.generator = generator; modifier.pad_length = 8;
        for (const auto& output : initial.feature_results.back().semantic_outputs) {
            const auto& r = output.semantic_ref;
            if (output.topology_type == PersistentTopologyType::edge && (allEdges || r.output_slot.rfind("VERTICAL_FROM_PROFILE_ENDPOINTS/",0) == 0))
                modifier.selections.push_back({r.feature_id,r.output_slot,r.source_ids});
        }
        check_shell_chain(kernel, {base,modifier}, "END_CAP/");

    }
    ProfilePadSpec loft;
    loft.feature_id = "loft"; loft.body_id = "body"; loft.generator = "LOFT";
    LoftSectionSpec bottom;
    bottom.sketch_id = "rectangle"; bottom.region = rectangular_region("rectangle", -15,-15,15,15);
    bottom.normal = {0,0,1}; bottom.u_direction = {1,0,0};
    bottom.seam_entity_id = bottom.region.outer.curves.front().entity_id;
    LoftSectionSpec top = bottom;
    top.sketch_id = "circle"; top.origin = {0,0,40};
    ProfileCurveSpec circle; circle.entity_id = "circle-edge"; circle.kind = "CIRCLE"; circle.radius = 10;
    top.region.id = "circle"; top.region.outer = {"circle-loop",{circle}}; top.seam_entity_id = circle.entity_id;
    loft.sections = {bottom,top};
    for (bool ruled : {false,true}) {
        SCOPED_TRACE(ruled);
        loft.ruled = ruled;
        check_shell_chain(kernel, {loft}, "LOFT_END_CAP");
    }
}

TEST(GeometryExchange, ShellOffsetRectangleToLargerCircle) {
    OSD_Parallel::SetUseOcctThreads(Standard_True);
    OSD_ThreadPool::DefaultPool(4)->SetNbDefaultThreadsToLaunch(4);
    OcctKernel kernel;
    ProfilePadSpec loft; loft.feature_id="loft"; loft.body_id="body"; loft.generator="LOFT";
    LoftSectionSpec bottom;
    bottom.sketch_id="rectangle";
    bottom.region=rectangular_region("rectangle",-82.8172482034993,-87.47795914135841,111.25953546530698,69.55214784189991);
    bottom.normal={0,0,1}; bottom.u_direction={1,0,0}; bottom.seam_entity_id=bottom.region.outer.curves.front().entity_id;
    auto top=bottom; top.sketch_id="circle"; top.origin={0,0,100};
    ProfileCurveSpec circle; circle.entity_id="circle-edge"; circle.kind="CIRCLE"; circle.radius=90;
    top.region.id="circle"; top.region.outer={"circle-loop",{circle}}; top.seam_entity_id=circle.entity_id;
    loft.sections={bottom,top};
    check_shell_chain(kernel, {loft}, "LOFT_END_CAP", {.5,1.0,2.0}, 100);
    gp_Trsf frame;
    frame.SetRotation(gp_Ax1(gp_Pnt(0,0,0),gp_Dir(1,2,3)),.41);
    frame.SetTranslationPart(gp_Vec(17,-23,11));
    for(auto& section:loft.sections) {
        const auto p=gp_Pnt(section.origin.x,section.origin.y,section.origin.z).Transformed(frame);
        const auto n=gp_Vec(section.normal.x,section.normal.y,section.normal.z).Transformed(frame);
        const auto u=gp_Vec(section.u_direction.x,section.u_direction.y,section.u_direction.z).Transformed(frame);
        section.origin={p.X(),p.Y(),p.Z()};section.normal={n.X(),n.Y(),n.Z()};section.u_direction={u.X(),u.Y(),u.Z()};
    }
    SCOPED_TRACE("rotated and translated expanding loft");
    check_shell_chain(kernel,{loft},"LOFT_END_CAP",{1.0},100,frame);
}

TEST(GeometryExchange, ShellBottomOfThreeSectionLoftWithFilletedBlindHole) {
    // Retained acceptance geometry: Part2, revision 01a14ad0-8ca9-7190-a9bf-33c8c2e04ec5.
    // Three sections, tilted circular tip, blind cut and a 0.1 mm floor fillet.
    OcctKernel kernel;
    ProfilePadSpec loft;
    loft.feature_id = "loft";
    loft.body_id = "body";
    loft.generator = "LOFT";
    LoftSectionSpec s0;
    s0.sketch_id = "section-0";
    s0.origin = {0, 0, -52.000000000000007};
    s0.normal = {0, 0, 1};
    s0.u_direction = {1, 0, 0};
    s0.region.id = "region-0";
    s0.region.outer.id = "loop-0";
    s0.correspondence_resolved = true;
    ProfileCurveSpec e00;
    e00.entity_id = "edge-0-0";
    e00.kind = "LINE";
    e00.start = {49.961746444860218, 6.2335554781294729};
    e00.end = {-1.7726789224060814e-26, 42.532889043741058};
    s0.region.outer.curves.push_back(e00);
    ProfileCurveSpec e01;
    e01.entity_id = "edge-0-1";
    e01.kind = "LINE";
    e01.start = {-1.7726789224060814e-26, 42.532889043741058};
    e01.end = {-49.961746444860225, 6.2335554781294746};
    s0.region.outer.curves.push_back(e01);
    ProfileCurveSpec e02;
    e02.entity_id = "edge-0-2";
    e02.kind = "LINE";
    e02.start = {-49.961746444860225, 6.2335554781294746};
    e02.end = {-30.878057440227845, -52.499999999999986};
    s0.region.outer.curves.push_back(e02);
    ProfileCurveSpec e03;
    e03.entity_id = "edge-0-3";
    e03.kind = "LINE";
    e03.start = {-30.878057440227845, -52.499999999999986};
    e03.end = {30.878057440227831, -52.499999999999993};
    s0.region.outer.curves.push_back(e03);
    ProfileCurveSpec e04;
    e04.entity_id = "edge-0-4";
    e04.kind = "LINE";
    e04.start = {30.878057440227831, -52.499999999999993};
    e04.end = {49.961746444860218, 6.2335554781294729};
    s0.region.outer.curves.push_back(e04);
    s0.seam_entity_id = "edge-0-4";
    s0.seam_angle = 0;
    LoftSectionSpec s1;
    s1.sketch_id = "section-1";
    s1.origin = {0, 0, -10};
    s1.normal = {0, 0, 1};
    s1.u_direction = {1, 0, 0};
    s1.region.id = "region-1";
    s1.region.outer.id = "loop-1";
    s1.correspondence_resolved = true;
    ProfileCurveSpec e10;
    e10.entity_id = "edge-1-0";
    e10.kind = "LINE";
    e10.start = {14.106846055019357, 4.5835921350012621};
    e10.end = {-1.851754311137969e-25, 14.832815729997476};
    s1.region.outer.curves.push_back(e10);
    ProfileCurveSpec e11;
    e11.entity_id = "edge-1-1";
    e11.kind = "LINE";
    e11.start = {-1.851754311137969e-25, 14.832815729997476};
    e11.end = {-14.106846055019357, 4.5835921350012594};
    s1.region.outer.curves.push_back(e11);
    ProfileCurveSpec e12;
    e12.entity_id = "edge-1-2";
    e12.kind = "LINE";
    e12.start = {-14.106846055019357, 4.5835921350012594};
    e12.end = {-8.7185103360643286, -12.000000000000002};
    s1.region.outer.curves.push_back(e12);
    ProfileCurveSpec e13;
    e13.entity_id = "edge-1-3";
    e13.kind = "LINE";
    e13.start = {-8.7185103360643286, -12.000000000000002};
    e13.end = {8.7185103360643339, -11.999999999999996};
    s1.region.outer.curves.push_back(e13);
    ProfileCurveSpec e14;
    e14.entity_id = "edge-1-4";
    e14.kind = "LINE";
    e14.start = {8.7185103360643339, -11.999999999999996};
    e14.end = {14.106846055019357, 4.5835921350012621};
    s1.region.outer.curves.push_back(e14);
    s1.seam_entity_id = "edge-1-4";
    s1.seam_angle = 0;
    LoftSectionSpec s2;
    s2.sketch_id = "section-2";
    s2.origin = {0, 0, 10};
    s2.normal = {0, -0.49999999999999994, 0.86602540378443871};
    s2.u_direction = {1, 0, 0};
    s2.region.id = "region-2";
    s2.region.outer.id = "loop-2";
    s2.correspondence_resolved = true;
    ProfileCurveSpec e20;
    e20.entity_id = "edge-2-0";
    e20.kind = "CIRCLE";
    e20.center = {0, -4.9999999999999991};
    e20.radius = 4;
    s2.region.outer.curves.push_back(e20);
    s2.seam_entity_id = "edge-2-0";
    s2.seam_angle = -0.94247779607693805;
    loft.sections = {s0, s1, s2};
    ProfilePadSpec hole;
    hole.feature_id = "hole";
    hole.body_id = "body";
    hole.profile_feature_id = "hole-sketch";
    hole.generator = "LINEAR_EXTRUDE";
    hole.body_operation = "REMOVE";
    hole.pad_length = 3.5;
    hole.reversed = true;
    hole.plane = "CUSTOM";
    hole.plane_origin = {2.3511410091698912, -7.1326440958103383, 5.8819660112501042};
    hole.plane_normal = {4.8000437120266786e-16, -0.50000000000000089, 0.86602540378443826};
    hole.plane_u_direction = {1, 2.4000218560133433e-16, -4.1569597938908572e-16};
    ProfileCurveSpec circle;
    circle.entity_id = "hole-edge";
    circle.kind = "CIRCLE";
    circle.center = {-2.3511410091698925, 3.2360679774997898};
    circle.radius = 1;
    ProfileRegionSpec region;
    region.id = "hole-region";
    region.outer = {"hole-loop", {circle}};
    hole.regions = {region};
    const auto cut = kernel.evaluateProfilePadsWithHistory({loft, hole});
    ProfilePadSpec fillet;
    fillet.feature_id = "fillet";
    fillet.body_id = "body";
    fillet.input_feature_id = "hole";
    fillet.generator = "FILLET";
    fillet.pad_length = .1;
    for (const auto& output : cut.feature_results.back().semantic_outputs) {
        const auto& r = output.semantic_ref;
        if (output.topology_type == PersistentTopologyType::edge && r.feature_id == "hole" &&
            r.output_slot == "END_BOUNDARY_FROM_PROFILE_EDGE/hole-edge")
            fillet.selections.push_back({r.feature_id, r.output_slot, r.source_ids});
    }
    ASSERT_EQ(fillet.selections.size(), 1U);
    for (bool rounded : {true, false}) {
        SCOPED_TRACE(rounded ? "filleted blind floor" : "sharp blind floor from diagnostic");
        std::vector<ProfilePadSpec> chain{loft, hole};
        if (rounded)
            chain.push_back(fillet);
        const auto upstream = kernel.evaluateProfilePadsWithHistory(chain);
        const auto original = kernel.serializeBrepr(upstream.geometry_id);
        EXPECT_NEAR(kernel.getVolume(upstream.geometry_id),
                    rounded ? 118683.70424869303 : 118683.6910660475, 1e-5);
        for (const double thickness :
             rounded ? std::vector<double>{2.} : std::vector<double>{.5, 1., 2.}) {
            SCOPED_TRACE(thickness);
            auto shellChain = chain;
            ProfilePadSpec shell;
            shell.feature_id = "shell";
            shell.body_id = "body";
            shell.input_feature_id = chain.back().feature_id;
            shell.generator = "SHELL";
            shell.pad_length = thickness;
            for (const auto& output : upstream.feature_results.back().semantic_outputs) {
                const auto& r = output.semantic_ref;
                if (output.topology_type == PersistentTopologyType::face &&
                    r.feature_id == "loft" && r.output_slot == "LOFT_START_CAP")
                    shell.selections.push_back({r.feature_id, r.output_slot, r.source_ids});
            }
            ASSERT_EQ(shell.selections.size(), 1U);
            shellChain.push_back(shell);
            const auto result = kernel.evaluateProfilePadsWithHistory(shellChain);
            EXPECT_EQ(kernel.getTopology(result.geometry_id).solid_count, 1U);
            EXPECT_TRUE(result.feature_results.back().topology_history_complete);
            EXPECT_GT(kernel.getVolume(result.geometry_id), 0);
            EXPECT_LT(kernel.getVolume(result.geometry_id), kernel.getVolume(upstream.geometry_id));
            const auto bytes = kernel.serializeBrepr(result.geometry_id);
            BRep_Builder builder;
            TopoDS_Shape shape;
            std::istringstream stream(std::string(bytes.begin(), bytes.end()));
            BRepTools::Read(shape, stream, builder);
            ASSERT_TRUE(BRepCheck_Analyzer(shape).IsValid());
            EXPECT_TRUE(BRepAlgoAPI_Check(shape, Standard_False, Standard_True).IsValid());
            // Open bottom, a retained top and blind floor: material is present within
            // the requested wall depth and absent beyond the inner wall.
            const auto state = [&](const gp_Pnt& p) {
                return BRepClass3d_SolidClassifier(shape, p, 1e-6).State();
            };
            EXPECT_EQ(state(gp_Pnt(0, -10, -51)), TopAbs_OUT);
            // A sharp blind-hole floor needs material around the source circular
            // edge, beyond either face's trimmed normal extrusion. Both sides of
            // the requested circular corner distance are checked independently.
            gp_Vec normal(hole.plane_normal.x, hole.plane_normal.y, hole.plane_normal.z);
            normal.Normalize();
            gp_Vec radial(hole.plane_u_direction.x, hole.plane_u_direction.y,
                          hole.plane_u_direction.z);
            radial.Normalize();
            const auto tangent = normal.Crossed(radial);
            gp_Pnt floor(hole.plane_origin.x, hole.plane_origin.y, hole.plane_origin.z);
            floor.Translate(radial * circle.center.x + tangent * circle.center.y - normal * 3.5);
            EXPECT_EQ(
                state(floor.Translated(radial * (1. + thickness * .5) - normal * (thickness * .5))),
                TopAbs_IN);
            EXPECT_EQ(
                state(floor.Translated(radial * (1. + thickness * .8) - normal * (thickness * .8))),
                TopAbs_OUT);

            int sampled = 0;
            TopoDS_Shape source;
            std::istringstream src(std::string(original.begin(), original.end()));
            BRepTools::Read(source, src, builder);
            for (TopExp_Explorer faces(source, TopAbs_FACE); faces.More(); faces.Next()) {
                const auto face = TopoDS::Face(faces.Current());
                BRepAdaptor_Surface surface(face);

                double u0, u1, v0, v1;
                BRepTools::UVBounds(face, u0, u1, v0, v1);
                for (double fu : {.25, .5, .75})
                    for (double fv : {.25, .5, .75}) {
                        const double u = u0 + (u1 - u0) * fu, v = v0 + (v1 - v0) * fv;
                        if (BRepClass_FaceClassifier(face, gp_Pnt2d(u, v), 1e-7).State() !=
                            TopAbs_IN)
                            continue;
                        gp_Pnt p;
                        gp_Vec du, dv;
                        surface.D1(u, v, p, du, dv);
                        if (p.Z() < -51)
                            continue;
                        auto n = du.Crossed(dv);
                        if (n.SquareMagnitude() < 1e-18)
                            continue;
                        n.Normalize();
                        if (face.Orientation() == TopAbs_REVERSED)
                            n.Reverse();
                        bool nearEdge = false;
                        const auto point = BRepBuilderAPI_MakeVertex(p).Vertex();
                        for (TopExp_Explorer edges(face, TopAbs_EDGE); edges.More(); edges.Next()) {
                            BRepExtrema_DistShapeShape distance(point, edges.Current());
                            if (!distance.IsDone() || distance.Value() < 6)
                                nearEdge = true;
                        }
                        if (nearEdge || BRepClass3d_SolidClassifier(
                                            source, p.Translated(n * (-1.5 * thickness)), 1e-6)
                                                .State() != TopAbs_IN)
                            continue;
                        EXPECT_EQ(state(p.Translated(n * (-.5 * thickness))), TopAbs_IN);
                        EXPECT_EQ(state(p.Translated(n * (-1.5 * thickness))), TopAbs_OUT);
                        ++sampled;
                    }
            }
            EXPECT_GE(sampled, 5);
            const auto mesh = kernel.tessellate(result.geometry_id);
            ASSERT_FALSE(mesh.triangles.empty());
            const std::set<uint32_t> rendered(mesh.face_ids.begin(), mesh.face_ids.end());
            EXPECT_EQ(rendered.size(), kernel.getTopology(result.geometry_id).face_count);
            EXPECT_FALSE(make_glb(mesh).empty());
            EXPECT_EQ(original, kernel.serializeBrepr(upstream.geometry_id));
        }
    }
}

TEST(GeometryExchange, LoftRectangleToCircleUsesActualSplitHistory) {
    OcctKernel kernel;
    ProfilePadSpec loft;
    loft.feature_id = "mixed-loft"; loft.body_id = "body"; loft.generator = "LOFT";
    LoftSectionSpec rectangle;
    rectangle.sketch_id = "rectangle";
    rectangle.region = rectangular_region("rectangle-region", -10, -10, 10, 10);
    rectangle.normal = {0, 0, 1}; rectangle.u_direction = {1, 0, 0};
    rectangle.seam_entity_id = rectangle.region.outer.curves.front().entity_id;
    LoftSectionSpec circle = rectangle;
    circle.sketch_id = "circle"; circle.origin = {0, 0, 20};
    ProfileCurveSpec curve; curve.entity_id = "circle-entity"; curve.kind = "CIRCLE";
    curve.center = {0, 0}; curve.radius = 10;
    circle.region.id = "circle-region"; circle.region.outer = {"circle-loop", {curve}};
    circle.seam_entity_id = curve.entity_id;
    loft.sections = {rectangle, circle};
    for (bool ruled : {false, true}) {
        loft.ruled = ruled;
        const auto result = kernel.evaluateProfilePadsWithHistory({loft});
        const auto& topology = kernel.getTopology(result.geometry_id);
        EXPECT_EQ(topology.solid_count, 1);
        const auto volume = kernel.getVolume(result.geometry_id);
        EXPECT_GT(volume, 20 * 3.14159265358979323846 * 100);
        EXPECT_LT(volume, 20 * 400);
        const auto& history = result.feature_results.back();
        EXPECT_TRUE(history.topology_history_complete);
        EXPECT_EQ(history.semantic_outputs.size(), topology.face_count + topology.edge_count + topology.vertex_count);
        bool start = false, end = false, circle_side = false;
        for (const auto& output : history.semantic_outputs) {
            if (output.semantic_ref.output_slot == "LOFT_START_CAP") { start = true; EXPECT_FALSE(output.evidence.measure_si); const auto& info=kernel.getTopologyProperties(result.geometry_id,"FACE",output.local_id); bool found=false;for(const auto& p:info.faces.front().properties)if(p.name=="area"){found=true;EXPECT_NEAR(p.number_value,400,1e-2);}EXPECT_TRUE(found); }
            if (output.semantic_ref.output_slot == "LOFT_END_CAP") { end = true; EXPECT_FALSE(output.evidence.measure_si); const auto& info=kernel.getTopologyProperties(result.geometry_id,"FACE",output.local_id); bool found=false;for(const auto& p:info.faces.front().properties)if(p.name=="area"){found=true;EXPECT_NEAR(p.number_value,3.14159265358979323846*100,1e-2);}EXPECT_TRUE(found); }
        }
        for (const auto& generated : history.topology_history.lineage) {
            for (const auto& source : generated.sources)
                if (source.feature_id == "circle" && source.output_slot == "PROFILE_EDGE/circle-entity") circle_side = true;
        }
        EXPECT_TRUE(start); EXPECT_TRUE(end); EXPECT_TRUE(circle_side);
        OcctKernel cold;
        EXPECT_EQ(cold.evaluateProfilePadsWithHistory({loft}).geometry_id, result.geometry_id);
    }
}

namespace {
LoftSectionSpec loft_rectangle(const std::string& id, double z) {
    LoftSectionSpec s;
    s.sketch_id = id;
    s.region = rectangular_region(id, -5, -3, 5, 3);
    s.origin = {0, 0, z};
    s.normal = {0, 0, 1};
    s.u_direction = {1, 0, 0};
    return s;
}
ProfilePadSpec loft_spec(std::vector<LoftSectionSpec> sections) {
    ProfilePadSpec p;
    p.feature_id = "loft";
    p.body_id = "body";
    p.generator = "LOFT";
    p.sections = std::move(sections);
    return p;
}
TopoDS_Shape loft_shape(OcctKernel& kernel, const GeometryId& id) {
    auto bytes = kernel.serializeBrepr(id);
    BRep_Builder builder;
    TopoDS_Shape shape;
    std::istringstream stream(std::string(bytes.begin(), bytes.end()));
    BRepTools::Read(shape, stream, builder);
    return shape;
}
}  // namespace
TEST(GeometryExchange, MergeImportedFacesRespectsSelectionAndMaterial) {
    OcctKernel kernel;
    const auto left = BRepPrimAPI_MakeBox(10, 20, 5).Shape();
    const auto right = BRepPrimAPI_MakeBox(gp_Pnt(10, 0, 0), 10, 20, 5).Shape();
    const auto casting = BRepAlgoAPI_Fuse(left, right).Shape();
    std::ostringstream stream;
    BRepTools::Write(casting, stream);
    const auto data = stream.str();
    const std::vector<uint8_t> bytes(data.begin(), data.end());
    auto seed = imported_box_seed(kernel, bytes);
    const auto original = kernel.evaluateProfilePadsWithHistory({}, bytes, &seed);
    ASSERT_EQ(kernel.getTopology(original.geometry_id).faces.size(), 10U);
    ProfilePadSpec merge;
    merge.feature_id = "merge";
    merge.body_id = seed.body_id;
    merge.input_feature_id = seed.feature_id;
    merge.generator = "MERGE_FACES";
    std::vector<FeatureTopologyRef> bottom;
    for (const auto& out : original.feature_results.back().semantic_outputs) {
        if (out.topology_type != PersistentTopologyType::face ||
            std::abs(out.evidence.direction.z) < .99) continue;
        const auto& ref = out.semantic_ref;
        (out.evidence.origin.z > 4 ? merge.selections : bottom)
            .push_back({ref.feature_id, ref.output_slot, ref.source_ids});
    }
    ASSERT_EQ(merge.selections.size(), 2U);
    ASSERT_EQ(bottom.size(), 2U);
    const auto local = kernel.evaluateProfilePadsWithHistory({merge}, bytes, &seed);
    EXPECT_EQ(kernel.getTopology(local.geometry_id).faces.size(), 9U);
    EXPECT_NEAR(kernel.getVolume(local.geometry_id), 2000, 1e-6);
    const auto& history = local.feature_results.back().topology_history;
    EXPECT_TRUE(std::any_of(history.lineage.begin(), history.lineage.end(), [](const auto& row) {
        return row.result.output_slot.rfind("MERGED_FROM/", 0) == 0;
    }));
    merge.selections.back() = bottom.front();
    EXPECT_THROW(kernel.evaluateProfilePadsWithHistory({merge}, bytes, &seed), std::exception);
    merge.selections.clear();
    EXPECT_THROW(kernel.evaluateProfilePadsWithHistory({merge}, bytes, &seed), std::exception);
    merge.generator = "MERGE_FACES_BODY";
    const auto full = kernel.evaluateProfilePadsWithHistory({merge}, bytes, &seed);
    EXPECT_EQ(kernel.getTopology(full.geometry_id).faces.size(), 6U);
    EXPECT_EQ(kernel.getTopology(full.geometry_id).edges.size(), 12U);
    EXPECT_NEAR(kernel.getVolume(full.geometry_id), 2000, 1e-6);
    EXPECT_EQ(kernel.getTopology(original.geometry_id).faces.size(), 10U);
}

TEST(GeometryExchange, ImportedCastingHealReplaceDraftAndVariableRounds) {
    OcctKernel kernel;
    const auto block = BRepPrimAPI_MakeBox(30, 20, 10).Shape();
    const auto boss =
        BRepPrimAPI_MakeCylinder(gp_Ax2(gp_Pnt(10, 10, 10), gp_Dir(0, 0, 1)), 3, 5).Shape();
    const auto casting = BRepAlgoAPI_Fuse(block, boss).Shape();
    std::ostringstream stream;
    BRepTools::Write(casting, stream);
    const auto data = stream.str();
    const std::vector<uint8_t> bytes(data.begin(), data.end());
    auto seed = imported_box_seed(kernel, bytes);
    const auto imported = kernel.evaluateProfilePadsWithHistory({}, bytes, &seed);
    auto pick = [](const auto& out) {
        return FeatureTopologyRef{out.semantic_ref.feature_id, out.semantic_ref.output_slot,
                                  out.semantic_ref.source_ids};
    };
    ProfilePadSpec heal;
    heal.feature_id = "remove-cast-boss";
    heal.body_id = seed.body_id;
    heal.input_feature_id = seed.feature_id;
    heal.generator = "DELETE_FACE";
    for (const auto& out : imported.feature_results.back().semantic_outputs) {
        if (out.topology_type != PersistentTopologyType::face)
            continue;
        if (out.evidence.geometry_type == "CYLINDER" || std::abs(out.evidence.origin.z - 15) < 1e-6)
            heal.selections.push_back(pick(out));
    }
    ASSERT_EQ(heal.selections.size(), 2U);
    const auto healed = kernel.evaluateProfilePadsWithHistory({heal}, bytes, &seed);
    EXPECT_NEAR(kernel.getVolume(healed.geometry_id), 6000, 1e-6);
    ProfilePadSpec replace;
    replace.feature_id = "mounting-seat";
    replace.body_id = seed.body_id;
    replace.input_feature_id = heal.feature_id;
    replace.generator = "REPLACE_FACE";
    replace.neutral_origin = {0, 0, 8};
    replace.neutral_normal = {-0.02, 0, 1};
    for (const auto& out : healed.feature_results.back().semantic_outputs)
        if (out.topology_type == PersistentTopologyType::face &&
            std::abs(out.evidence.origin.z - 10) < 1e-6 && std::abs(out.evidence.direction.z) > .99)
            replace.selections.push_back(pick(out));
    ASSERT_EQ(replace.selections.size(), 1U);
    auto seat = kernel.evaluateProfilePadsWithHistory({heal, replace}, bytes, &seed);
    EXPECT_NEAR(kernel.getVolume(seat.geometry_id), 30 * 20 * 8.3, 1e-5);
    auto round = replace;
    round.feature_id = "cast-round";
    round.generator = "FILLET";
    round.input_feature_id = replace.feature_id;
    round.selections.clear();
    round.pad_length = .5;
    round.second_length = 1.5;
    for (const auto& out : seat.feature_results.back().semantic_outputs)
        if (out.topology_type == PersistentTopologyType::edge &&
            out.evidence.geometry_type == "LINE" && std::abs(out.evidence.direction.x) > .99 &&
            std::abs(out.evidence.origin.z) < 1e-7) {
            round.selections.push_back(pick(out));
            break;
        }
    ASSERT_EQ(round.selections.size(), 1U);
    auto varied = kernel.evaluateProfilePadsWithHistory({heal, replace, round}, bytes, &seed);
    const double variable_volume = kernel.getVolume(varied.geometry_id);
    round.second_length = 0;
    auto uniform = kernel.evaluateProfilePadsWithHistory({heal, replace, round}, bytes, &seed);
    EXPECT_LT(variable_volume, kernel.getVolume(uniform.geometry_id) - 1);
    ProfilePadSpec draft;
    draft.generator = "DRAFT";
    draft.body_id = seed.body_id;
    draft.feature_id = "draw";
    draft.input_feature_id = heal.feature_id;
    draft.neutral_normal = {0, 0, 1};
    draft.revolve_angle = .06;
    draft.draft_pull_direction = {.15, 0, 1};
    for (const auto& out : healed.feature_results.back().semantic_outputs)
        if (out.topology_type == PersistentTopologyType::face &&
            std::abs(out.evidence.direction.x) > .99) {
            draft.selections.push_back(pick(out));
            break;
        }
    ASSERT_EQ(draft.selections.size(), 1U);
    const auto pulled = kernel.evaluateProfilePadsWithHistory({heal, draft}, bytes, &seed);
    EXPECT_TRUE(pulled.feature_results.back().topology_history_complete);
    draft.draft_pull_direction = {1, 0, 0};
    EXPECT_THROW(kernel.evaluateProfilePadsWithHistory({heal, draft}, bytes, &seed),
                 std::exception);
}

TEST(GeometryExchange, HollowReducerPreservesPassageAndColdNaming) {
    auto a = loft_rectangle("inlet", 0), b = loft_rectangle("outlet", 30);
    b.region = rectangular_region("outlet", -10, -6, 10, 6);
    for (auto* section : {&a, &b}) {
        ProfileCurveSpec circle;
        circle.kind = "CIRCLE";
        circle.entity_id = section->sketch_id + "-bore";
        circle.radius = section == &a ? 1 : 2;
        section->region.holes.push_back({section->sketch_id + "-loop", {circle}});
    }
    auto reducer = loft_spec({a, b});
    reducer.ruled = true;
    reducer.sections = resolve_loft_correspondence(reducer.sections);
    ASSERT_TRUE(reducer.sections.front().bore);
    EXPECT_EQ(reducer.sections.front().bore->loop_id, "inlet-loop");
    OcctKernel kernel, cold;
    const auto result = kernel.evaluateProfilePadsWithHistory({reducer});
    EXPECT_NEAR(kernel.getVolume(result.geometry_id), 4200 - 70 * std::acos(-1.), 1e-5);
    EXPECT_EQ(kernel.getTopology(result.geometry_id).solid_count, 1);
    EXPECT_TRUE(result.feature_results.back().topology_history_complete);
    const auto rebuilt = cold.evaluateProfilePadsWithHistory({reducer});
    EXPECT_EQ(result.feature_results.back().topology_history.evidence_digest,
              rebuilt.feature_results.back().topology_history.evidence_digest);
    reducer.sections.back().region.holes.clear();
    EXPECT_THROW(kernel.evaluateProfilePadsWithHistory({reducer}), std::invalid_argument);
}

TEST(GeometryExchange, LoftAutomaticCorrespondencePreservesAcceptedCyclicOrder) {
    auto a = loft_rectangle("a", 0), b = loft_rectangle("b", 10), c = loft_rectangle("c", 20);
    std::rotate(b.region.outer.curves.begin(), b.region.outer.curves.begin() + 2,
                b.region.outer.curves.end());
    std::reverse(c.region.outer.curves.begin(), c.region.outer.curves.end());
    for (auto& edge : c.region.outer.curves)
        edge.reversed = !edge.reversed;
    auto manual=a;manual.reversed=true;
    const auto anchored=resolve_loft_correspondence({manual,b});
    EXPECT_FALSE(anchored[0].seam_entity_id.empty());EXPECT_TRUE(anchored[0].reversed);
    auto resolved = resolve_loft_correspondence({a, b, c});
    ASSERT_EQ(resolved.size(), 3);
    EXPECT_TRUE(resolved[2].reversed != resolved[0].reversed);
    OcctKernel kernel;
    const auto result = kernel.evaluateProfilePadsWithHistory({loft_spec(resolved)});
    EXPECT_NEAR(kernel.getVolume(result.geometry_id), 1200, 1e-5);
    const auto shape = loft_shape(kernel, result.geometry_id);
    for (double z : {0.0, 10.0, 20.0})
        for (const gp_Pnt p : {gp_Pnt(-5, -3, z), gp_Pnt(5, 3, z)}) {
            BRepExtrema_DistShapeShape distance(BRepBuilderAPI_MakeVertex(p), shape);
            ASSERT_TRUE(distance.IsDone());
            EXPECT_LT(distance.Value(), 1e-7);
        }
    EXPECT_FALSE(a.correspondence_resolved);
    EXPECT_TRUE(a.seam_entity_id.empty());
    EXPECT_TRUE(result.feature_results.back().topology_history_complete);
    for (auto& s : resolved)
        std::rotate(s.region.outer.curves.begin(), s.region.outer.curves.begin() + 1,
                    s.region.outer.curves.end());
    const auto again = resolve_loft_correspondence(resolved);
    for (std::size_t i = 0; i < 3; ++i)
        EXPECT_EQ(again[i].seam_entity_id, resolved[i].seam_entity_id);
    OcctKernel cold;
    EXPECT_EQ(cold.evaluateProfilePadsWithHistory({loft_spec(again)}).geometry_id,
              result.geometry_id);
    resolved[1].seam_entity_id = "deleted";
    EXPECT_THROW(resolve_loft_correspondence(resolved), std::invalid_argument);
}
TEST(GeometryExchange, LoftTruePointEndpointsAndCutTool) {
    for (bool first : {false, true})
        for (bool intermediate : {false, true}) {
            auto base = loft_rectangle("base", 0);
            LoftSectionSpec tip;
            tip.sketch_id = "tip-sketch";
            tip.point_id = "tip";
            tip.point = {0, 0, 20};
            std::vector<LoftSectionSpec> sections{base};
            if (intermediate) {
                auto mid = loft_rectangle("mid", 10);
                mid.region = rectangular_region("mid", -2.5, -1.5, 2.5, 1.5);
                sections.push_back(mid);
            }
            sections.push_back(tip);
            if (first)
                std::reverse(sections.begin(), sections.end());
            OcctKernel kernel;
            const auto loft = loft_spec(sections);
            const auto result = kernel.evaluateProfilePadsWithHistory({loft});
            EXPECT_NEAR(kernel.getVolume(result.geometry_id), 400, 1e-4);
            EXPECT_TRUE(BRepCheck_Analyzer(loft_shape(kernel, result.geometry_id)).IsValid());
            const auto& history = result.feature_results.back();
            EXPECT_TRUE(history.topology_history_complete);
            bool namedTip = false;
            for (const auto& out : history.semantic_outputs) {
                if (out.semantic_ref.output_slot ==
                    (first ? "LOFT_START_VERTEX" : "LOFT_END_VERTEX")) {
                    namedTip = true;
                    EXPECT_EQ(out.topology_type, PersistentTopologyType::vertex);
                }
                EXPECT_NE(out.semantic_ref.output_slot, first ? "LOFT_START_CAP" : "LOFT_END_CAP");
            }
            EXPECT_TRUE(namedTip);
            ProfilePadSpec stock;
            stock.feature_id = "stock";
            stock.body_id = "body";
            stock.profile_feature_id = "stock-sketch";
            stock.regions = {rectangular_region("stock", -8, -8, 8, 8)};
            stock.pad_length = 20;
            auto cut = loft;
            cut.body_operation = "REMOVE";
            cut.input_feature_id = "stock";
            const auto cutResult = kernel.evaluateProfilePadsWithHistory({stock, cut});
            EXPECT_NEAR(kernel.getVolume(cutResult.geometry_id), 5120 - 400, 1e-4);
            EXPECT_TRUE(cutResult.feature_results.back().topology_history_complete);
        }
    auto a = loft_rectangle("a", 0), b = loft_rectangle("b", 20);
    LoftSectionSpec p;
    p.point_id = "p";
    p.point = {0, 0, 10};
    EXPECT_THROW(resolve_loft_correspondence({a, p, b}), std::invalid_argument);
    EXPECT_THROW(resolve_loft_correspondence({p, p}), std::invalid_argument);
}
TEST(GeometryExchange, LoftCirclePhaseAndManualTwist) {
    auto a = loft_rectangle("a", 0), b = loft_rectangle("b", 10), c = loft_rectangle("c", 20);
    b.u_direction = {std::cos(0.35), std::sin(0.35), 0};
    auto automatic = resolve_loft_correspondence({a, b, c});
    auto manual = automatic;
    manual[1].seam_entity_id = manual[1].region.outer.curves[1].entity_id;
    auto kept = resolve_loft_correspondence(manual);
    EXPECT_EQ(kept[1].seam_entity_id, manual[1].seam_entity_id);
    OcctKernel kernel;
    EXPECT_NO_THROW(kernel.evaluateProfilePadsWithHistory({loft_spec(automatic)}));
    LoftSectionSpec circle = a;
    circle.sketch_id = "circle";
    circle.origin.z = 20;
    ProfileCurveSpec curve;
    curve.entity_id = "circle-edge";
    curve.kind = "CIRCLE";
    curve.radius = 3;
    circle.region = {"circle", {"circle-loop", {curve}}, {}};
    auto paired = resolve_loft_correspondence({a, circle});
    EXPECT_NE(paired[1].seam_angle, 0);
    EXPECT_NO_THROW(kernel.evaluateProfilePadsWithHistory({loft_spec(paired)}));
    paired[1].seam_angle += 2 * M_PI;
    const auto wrap = resolve_loft_correspondence(paired);
    EXPECT_DOUBLE_EQ(wrap[1].seam_angle, paired[1].seam_angle);
    EXPECT_NO_THROW(kernel.evaluateProfilePadsWithHistory({loft_spec(wrap)}));
    auto lower = circle;
    lower.sketch_id = "lower";
    lower.origin.z = 0;
    lower.seam_angle = 0.37;
    lower.correspondence_resolved = true;
    const auto cylinderSections = resolve_loft_correspondence({lower, circle});
    const auto cylinder = kernel.evaluateProfilePadsWithHistory({loft_spec(cylinderSections)});
    EXPECT_NEAR(kernel.getVolume(cylinder.geometry_id), M_PI * 9 * 20, 1e-4);
    auto twist = cylinderSections;
    twist[1].seam_angle += 0.4;
    auto twisted = loft_spec(twist);
    twisted.ruled = true;
    const auto twistedResult = kernel.evaluateProfilePadsWithHistory({twisted});
    EXPECT_LT(kernel.getVolume(twistedResult.geometry_id),
              kernel.getVolume(cylinder.geometry_id) - 1);
    EXPECT_TRUE(twistedResult.feature_results.back().topology_history_complete);
}
TEST(GeometryExchange, LoftPerpendicularSectionsWithIntermediateAndInvalidCrossing) {
    auto a = loft_rectangle("a", 0), b = loft_rectangle("b", 10), c = loft_rectangle("c", 20);
    b.origin = {0, 10, 10};
    b.normal = {0, std::sqrt(0.5), std::sqrt(0.5)};
    c.origin = {0, 20, 10};
    c.normal = {0, 1, 0};
    OcctKernel kernel;
    const auto resolved=resolve_loft_correspondence({a,b,c});
    const auto result=kernel.evaluateProfilePadsWithHistory({loft_spec(resolved)});
    const auto shape=loft_shape(kernel,result.geometry_id);
    for(const auto& section:loft_connection_points(resolved)) for(const auto& p:section)
        EXPECT_EQ(BRepClass3d_SolidClassifier(shape,gp_Pnt(p.x,p.y,p.z),1e-6).State(),TopAbs_ON);
    c.origin = {0, 0, 0};
    try { kernel.evaluateProfilePadsWithHistory({loft_spec({a,c})});FAIL()<<"intersecting perpendicular sections accepted"; }
    catch(const std::exception& e) { EXPECT_NE(std::string(e.what()).find("LOFT_"),std::string::npos);EXPECT_EQ(std::string(e.what()).find("body cut failed"),std::string::npos); }
}

TEST(GeometryExchange, LoftOppositeSupportNormalsAndDegenerateTip) {
    auto a = loft_rectangle("a", 0), b = loft_rectangle("b", 20);
    b.normal = {0, 0, -1};
    OcctKernel kernel;
    const auto parallel = kernel.evaluateProfilePadsWithHistory({loft_spec({a, b})});
    EXPECT_NEAR(kernel.getVolume(parallel.geometry_id), 1200, 1e-5);
    ProfileCurveSpec c;
    c.entity_id = "circle";
    c.kind = "CIRCLE";
    c.radius = 5;
    a.region = {"circle", {"circle-loop", {c}}, {}};
    LoftSectionSpec p;
    p.sketch_id = "tip";
    p.point_id = "point";
    p.point = {0, 0, 20};
    const auto cone = kernel.evaluateProfilePadsWithHistory({loft_spec({a, p})});
    EXPECT_NEAR(kernel.getVolume(cone.geometry_id), M_PI * 25 * 20 / 3, 1e-5);
    EXPECT_TRUE(cone.feature_results.back().topology_history_complete);
    EXPECT_FALSE(kernel.tessellate(cone.geometry_id).triangles.empty());
    const auto shape = loft_shape(kernel, cone.geometry_id);
    bool degenerate = false;
    for (TopExp_Explorer e(shape, TopAbs_EDGE); e.More(); e.Next())
        degenerate |= BRep_Tool::Degenerated(TopoDS::Edge(e.Current()));
    EXPECT_TRUE(degenerate);
}

}  // namespace occccad::kernel

namespace occccad::kernel {
namespace {
// Exact section frames and profile lines from CAD_DIAGNOSTIC
// 01a10b4e.../20261005T155112.915914014Z-6e8d2d51035cff5b.
std::vector<LoftSectionSpec> main_fan_loft_sections() {
    std::vector<LoftSectionSpec> sections;
    {
        LoftSectionSpec s;
        s.sketch_id = "sketch-e98ff5608dcf5c830a64";
        s.region.id = "region";
        s.origin = {-8.660254037809363, -15.000000000007274, 20};
        s.normal = {-1.7188722466065913e-13, 1, 0};
        s.u_direction = {0, 0, 1};
        {
            ProfileCurveSpec c;
            c.entity_id = "d2340497-65d7-4056-a37a-c4d4813eefef";
            c.kind = "LINE";
            c.start = {-11.023932256648603, 10.392304845378343};
            c.end = {-9.023932256653687, 6.928203230237654};
            s.region.outer.curves.push_back(c);
        }
        {
            ProfileCurveSpec c;
            c.entity_id = "aac29d6c-adb0-43c2-9c0b-61b0e8f5bede";
            c.kind = "LINE";
            c.start = {-9.023932256653687, 6.928203230237654};
            c.end = {-11.622008468009206, 5.428203230241471};
            s.region.outer.curves.push_back(c);
        }
        {
            ProfileCurveSpec c;
            c.entity_id = "ea724dc0-991b-4b47-9f09-2715e789649e";
            c.kind = "LINE";
            c.start = {-11.622008468009206, 5.428203230241471};
            c.end = {-13.622008468004125, 8.892304845382158};
            s.region.outer.curves.push_back(c);
        }
        {
            ProfileCurveSpec c;
            c.entity_id = "ce931f2d-0c14-4ac7-aeb0-6920563c3684";
            c.kind = "LINE";
            c.start = {-13.622008468004125, 8.892304845382158};
            c.end = {-11.023932256648603, 10.392304845378343};
            s.region.outer.curves.push_back(c);
        }
        sections.push_back(s);
    }
    {
        LoftSectionSpec s;
        s.sketch_id = "sketch-90f7664622649ae7e30b";
        s.region.id = "region";
        s.origin = {13.279056191361388, -22.99999999999999, 2.309401076708165};
        s.normal = {0.49999999999872985, 5.350852692531982e-16, 0.866025403785172};
        s.u_direction = {-2.6754263462591947e-16, 1, -4.633974363644985e-16};
        {
            ProfileCurveSpec c;
            c.entity_id = "5fbadcc9-c016-4e59-9b30-40df5c8dabb7";
            c.kind = "LINE";
            c.start = {-1.6064444463794845e-14, 17.333333333320333};
            c.end = {-1.2357264967320021e-14, 13.333333333320333};
            s.region.outer.curves.push_back(c);
        }
        {
            ProfileCurveSpec c;
            c.entity_id = "4bd271aa-8480-4869-a8a8-6b7bf7fd41a6";
            c.kind = "LINE";
            c.start = {-1.2357264967320021e-14, 13.333333333320333};
            c.end = {-4.000000000000012, 13.33333333332033};
            s.region.outer.curves.push_back(c);
        }
        {
            ProfileCurveSpec c;
            c.entity_id = "7be34a5d-809d-45f4-9b7f-f0ca1cfcea71";
            c.kind = "LINE";
            c.start = {-4.000000000000012, 13.33333333332033};
            c.end = {-4.000000000000016, 17.33333333332033};
            s.region.outer.curves.push_back(c);
        }
        {
            ProfileCurveSpec c;
            c.entity_id = "38ab9f48-831c-4317-b79b-a4a394d68f08";
            c.kind = "LINE";
            c.start = {-4.000000000000016, 17.33333333332033};
            c.end = {-1.6064444463794845e-14, 17.333333333320333};
            s.region.outer.curves.push_back(c);
        }
        sections.push_back(s);
    }
    return sections;
}
}  // namespace
TEST(GeometryExchange, LoftMainFanPerpendicularToolAndCut) {
    OcctKernel kernel;
    const auto sections = main_fan_loft_sections();
    const auto resolved = resolve_loft_correspondence(sections);
    const auto tool = kernel.evaluateProfilePadsWithHistory({loft_spec(resolved)});
    EXPECT_NEAR(kernel.getVolume(tool.geometry_id), 72, 1e-5);
    EXPECT_TRUE(tool.feature_results.back().topology_history_complete);
    EXPECT_TRUE(BRepAlgoAPI_Check(loft_shape(kernel, tool.geometry_id), false, true).IsValid());
    EXPECT_EQ(resolve_loft_correspondence(resolved).back().seam_entity_id,
              resolved.back().seam_entity_id);
    OcctKernel cold;
    EXPECT_EQ(cold.evaluateProfilePadsWithHistory({loft_spec(resolved)}).geometry_id,
              tool.geometry_id);
    for (bool ruled : {false, true}) {
        auto cut = loft_spec(resolved);
        cut.body_operation = "REMOVE";
        cut.ruled = ruled;
        ProfilePadSpec stock;
        stock.feature_id = "stock";
        stock.body_id = "body";
        stock.profile_feature_id = "stock-sketch";
        stock.regions = {rectangular_region("stock", -30, -40, 30, 20)};
        stock.plane_origin = {0, 0, -20};
        stock.plane_normal = {0, 0, 1};
        stock.plane_u_direction = {1, 0, 0};
        stock.pad_length = 60;
        cut.input_feature_id = "stock";
        const auto result = kernel.evaluateProfilePadsWithHistory({stock, cut});
        // Numerical volume integration of the large stock is checked to
        // 1e-4 mm^3 (under 5e-10 relative), independently of shape tolerances.
        EXPECT_NEAR(kernel.getVolume(result.geometry_id), 216000 - 72, 1e-4);
        MeasurementElement measured;
        measured.geometry.geometry_id = result.geometry_id;
        measured.geometry.rotation = {0, 0, 0, 1};
        measured.kind = "BODY";
        measured.mode = "GEOMETRY";
        const auto item = kernel.measure_geometry("ITEM", {{measured}});
        ASSERT_TRUE(item.complete) << item.diagnostic;
        EXPECT_NEAR(item.values.at("volumeMm3"), 216000 - 72, 1e-4);
        EXPECT_TRUE(result.feature_results.back().topology_history_complete);
    }
    auto invalid = resolved;
    invalid.back().reversed = !invalid.back().reversed;
    // A stored/manual fold remains an error, never silently auto-corrected.
    EXPECT_THROW(kernel.evaluateProfilePadsWithHistory({loft_spec(invalid)}), std::runtime_error);
}
TEST(GeometryExchange, LoftStraightSplineBoundariesHaveLinearEvidence) {
    OcctKernel kernel;
    auto a = loft_rectangle("a", 0), b = loft_rectangle("b", 10), c = loft_rectangle("c", 20);
    b.region = rectangular_region("b", -4, -2, 4, 2);
    c.region = rectangular_region("c", -3, -1, 3, 1);
    const auto result = kernel.evaluateProfilePadsWithHistory({loft_spec({a, b, c})});
    const auto shape = loft_shape(kernel, result.geometry_id);
    TopTools_IndexedMapOfShape edges;
    TopExp::MapShapes(shape, TopAbs_EDGE, edges);
    size_t certified = 0;
    for (const auto& output : result.feature_results.back().semantic_outputs) {
        if (output.topology_type != PersistentTopologyType::edge)
            continue;
        const auto& edge = TopoDS::Edge(edges(static_cast<int>(output.local_id)));
        BRepAdaptor_Curve curve(edge);
        const auto first = curve.Value(curve.FirstParameter()),
                   last = curve.Value(curve.LastParameter());
        if (std::abs(first.Z() - last.Z()) > 1e-6)
            continue;
        ++certified;
        EXPECT_EQ(output.evidence.geometry_type, "LINE");
        const auto& e = output.evidence;
        const gp_Pnt origin(e.origin.x, e.origin.y, e.origin.z);
        const gp_Vec direction(e.direction.x, e.direction.y, e.direction.z);
        ASSERT_TRUE(e.parameter_start && e.parameter_end);
        EXPECT_LT(origin.Translated(direction * *e.parameter_start).Distance(first), 1e-7);
        EXPECT_LT(origin.Translated(direction * *e.parameter_end).Distance(last), 1e-7);
        EXPECT_EQ(kernel.getTopology(result.geometry_id).edges[output.local_id - 1].curve_type, 0);
    }
    EXPECT_EQ(certified, 8U);
}
TEST(GeometryExchange, LinearSplineRecognitionRejectsBendsAndBacktracking) {
    for (int fixture = 0; fixture < 3; ++fixture) {
        TColgp_Array1OfPnt poles(1, 4);
        poles.SetValue(1, gp_Pnt(0, 0, 0));
        poles.SetValue(2, gp_Pnt(fixture == 2 ? 40 : 10, fixture == 1 ? 1e-3 : 0, 0));
        poles.SetValue(3, gp_Pnt(fixture == 2 ? -10 : 20, 0, 0));
        poles.SetValue(4, gp_Pnt(30, 0, 0));
        TColStd_Array1OfReal knots(1, 2);
        knots.SetValue(1, 0);
        knots.SetValue(2, 1);
        TColStd_Array1OfInteger mult(1, 2);
        mult.SetValue(1, 4);
        mult.SetValue(2, 4);
        Handle(Geom_BSplineCurve) curve = new Geom_BSplineCurve(poles, knots, mult, 3);
        const auto edge = BRepBuilderAPI_MakeEdge(curve).Edge();
        std::ostringstream stream;
        BRepTools::Write(edge, stream);
        const auto bytes = stream.str();
        OcctKernel kernel;
        const auto id = kernel.loadBrepr({bytes.begin(), bytes.end()});
        const auto frozen = kernel.serializeBrepr(id);
        EXPECT_EQ(kernel.getTopology(id).edges.front().curve_type, fixture == 0 ? 0 : 3);
        EXPECT_EQ(kernel.serializeBrepr(id), frozen);
    }
}
}  // namespace occccad::kernel

namespace occccad::kernel {
TEST(GeometryExchange, LoftCutCircularAndMirrorUseOnlyToolWithMemberHistory) {
    OcctKernel kernel;
    ProfilePadSpec base;
    base.feature_id="stock"; base.body_id="body"; base.profile_feature_id="stock-sketch";
    base.regions={rectangular_region("stock-region",-30,-30,30,30)};base.pad_length=10;
    auto eccentric=base;eccentric.feature_id="eccentric";eccentric.body_operation="REMOVE";
    eccentric.regions={rectangular_region("eccentric-region",-2,17,2,19)};
    auto a=loft_rectangle("section-a",0),b=loft_rectangle("section-b",10);
    a.region=rectangular_region("section-a",8,-2,12,2);
    b.region=rectangular_region("section-b",9,-1,11,1);
    auto cut=loft_spec({a,b});cut.body_operation="REMOVE";
    const auto seed=kernel.evaluateProfilePadsWithHistory({base,eccentric,cut});
    const double seed_volume=kernel.getVolume(seed.geometry_id);
    const double tool_volume=kernel.getVolume(kernel.evaluateProfilePadsWithHistory({loft_spec({a,b})}).geometry_id);
    ProfilePadSpec pattern;pattern.feature_id="copies";pattern.body_id="body";pattern.input_feature_id="loft";
    pattern.generator="SOLID_PATTERN";pattern.body_operation="REMOVE";
    pattern.pattern_source_feature_id="loft";pattern.pattern_source_kind="GENERATOR_TOOL";
    for(const bool mirror : {false,true}) {
        pattern.pattern_placements={{0,{1,0,0,0,0,1,0,0,0,0,1,0}},
            {1,mirror?std::array<double,12>{-1,0,0,0,0,1,0,0,0,0,1,0}:std::array<double,12>{-1,0,0,0,0,-1,0,0,0,0,1,0}}};
        const auto result=kernel.evaluateProfilePadsWithHistory({base,eccentric,cut,pattern});
        EXPECT_NEAR(kernel.getVolume(result.geometry_id),seed_volume-tool_volume,1e-5);
        ASSERT_TRUE(result.feature_results.back().topology_history_complete);
        EXPECT_EQ(kernel.getTopology(result.geometry_id).solid_count,1U);
        std::set<std::string> names;
        for(const auto& out:result.feature_results.back().semantic_outputs)
            if(out.semantic_ref.output_slot.find("MEMBER/1/")==0)names.insert(out.semantic_ref.output_slot);
        ASSERT_FALSE(names.empty());
        OcctKernel cold;
        const auto rebuilt=cold.evaluateProfilePadsWithHistory({base,eccentric,cut,pattern});
        EXPECT_NEAR(cold.getVolume(rebuilt.geometry_id),kernel.getVolume(result.geometry_id),1e-8);
        std::set<std::string> cold_names;
        for(const auto& out:rebuilt.feature_results.back().semantic_outputs)
            if(out.semantic_ref.output_slot.find("MEMBER/1/")==0)cold_names.insert(out.semantic_ref.output_slot);
        EXPECT_EQ(names,cold_names);
    }
    EXPECT_NEAR(kernel.getVolume(seed.geometry_id),seed_volume,1e-8);
    pattern.pattern_placements[1].matrix[0]=2;
    EXPECT_THROW(kernel.evaluateProfilePadsWithHistory({base,eccentric,cut,pattern}),std::exception);
}
} // namespace occccad::kernel

namespace occccad::kernel {
TEST(GeometryExchange, MirrorLoftAdditiveRangeAndExplicitBodyStageRemainDistinct) {
    OcctKernel kernel;
    ProfilePadSpec base; base.feature_id="base";base.body_id="body";base.profile_feature_id="base-sketch";
    base.regions={rectangular_region("base",-10,-10,10,10)};base.pad_length=10;
    auto a=loft_rectangle("a",0),b=loft_rectangle("b",10);
    a.region=rectangular_region("a",8,-2,20,2);b.region=rectangular_region("b",8,-2,20,2);
    auto loft=loft_spec({a,b});loft.body_operation="ADD";
    auto seed=kernel.evaluateProfilePadsWithHistory({base,loft});
    EXPECT_NEAR(kernel.getVolume(seed.geometry_id),4400,1e-6);
    ProfilePadSpec mirror;mirror.feature_id="mirror";mirror.body_id="body";mirror.input_feature_id="loft";
    mirror.generator="SOLID_PATTERN";mirror.body_operation="ADD";mirror.pattern_source_feature_id="loft";
    mirror.pattern_placements={{0,{1,0,0,0,0,1,0,0,0,0,1,0}},{1,{-1,0,0,0,0,1,0,0,0,0,1,0}}};
    for(const std::string kind : {"GENERATOR_TOOL","FEATURE_DELTA"}) {
        mirror.pattern_source_kind=kind;mirror.pattern_start_feature_id=kind=="FEATURE_DELTA"?"loft":"";
        auto result=kernel.evaluateProfilePadsWithHistory({base,loft,mirror});
        EXPECT_NEAR(kernel.getVolume(result.geometry_id),4800,1e-6);
        ASSERT_TRUE(result.feature_results.back().topology_history_complete);
        EXPECT_EQ(kernel.getTopology(result.geometry_id).solid_count,1U);
    }
    mirror.pattern_source_kind="BODY_STAGE";mirror.pattern_start_feature_id="";
    mirror.pattern_result_mode="MEMBER_TOOLS";mirror.pattern_placements[1].matrix[3]=100;
    auto whole=kernel.evaluateProfilePadsWithHistory({base,loft,mirror});
    EXPECT_NEAR(kernel.getVolume(whole.geometry_id),4400,1e-6);
    EXPECT_EQ(kernel.getTopology(whole.geometry_id).solid_count,1U);
    ASSERT_TRUE(whole.feature_results.back().topology_history_complete);
}
}

namespace occccad::kernel {
TEST(GeometryExchange, IncrementalStagesResumeEditEvictAndColdNaming) {
    OcctKernel kernel;
    auto generator=[](const std::string& id,double x,double y,double width,double height,double length){
        ProfilePadSpec p;p.feature_id=id;p.body_id="runtime-body";p.profile_feature_id="sketch-"+id;
        p.regions={rectangular_region("profile-"+id,x,y,x+width,y+height)};p.pad_length=length;p.body_operation="ADD";return p;
    };
    auto a=generator("base",0,0,20,20,5);
    auto b=generator("stem",5,5,10,10,15);b.input_feature_id=a.feature_id;
    auto c=generator("tip",7,7,6,6,20);c.input_feature_id=b.feature_id;
    PartRuntimeStats stats;
    PartRuntimeOptions runtime;runtime.stage_keys={"base-5","stem-15"};runtime.stats=&stats;
    kernel.evaluateProfilePadsWithHistory({a,b},{},nullptr,runtime);
    EXPECT_EQ(stats.stages_executed,2U);EXPECT_EQ(stats.generator_calls,2U);
    runtime.stage_keys.push_back("tip-20");
    const auto appended=kernel.evaluateProfilePadsWithHistory({a,b,c},{},nullptr,runtime);
    EXPECT_EQ(stats.stages_reused,2U);EXPECT_EQ(stats.stages_executed,1U);EXPECT_EQ(stats.generator_calls,1U);
    const auto frozen=kernel.serializeBrepr(appended.geometry_id);
    b.pad_length=16;runtime.stage_keys={"base-5","stem-16","tip-from-16"};
    const auto edited=kernel.evaluateProfilePadsWithHistory({a,b,c},{},nullptr,runtime);
    EXPECT_EQ(stats.stages_reused,1U);EXPECT_EQ(stats.stages_executed,2U);
    EXPECT_EQ(kernel.serializeBrepr(appended.geometry_id),frozen) << "preview must not mutate accepted shape";
    runtime.force_cold=true;
    const auto cold=kernel.evaluateProfilePadsWithHistory({a,b,c},{},nullptr,runtime);
    EXPECT_EQ(stats.stages_reused,0U);EXPECT_EQ(stats.stages_executed,3U);
    EXPECT_EQ(cold.geometry_id,edited.geometry_id);
    ASSERT_EQ(cold.feature_results.size(),edited.feature_results.size());
    for(size_t i=0;i<cold.feature_results.size();++i){
        EXPECT_TRUE(cold.feature_results[i].topology_history_complete);
        EXPECT_EQ(cold.feature_results[i].topology_history.evidence_digest,edited.feature_results[i].topology_history.evidence_digest);
        EXPECT_EQ(cold.feature_results[i].semantic_outputs.size(),edited.feature_results[i].semantic_outputs.size());
    }
    runtime.force_cold=false;kernel.set_runtime_cache_budget(1);EXPECT_EQ(kernel.runtime_cache_bytes(),0U);
    const auto evicted=kernel.evaluateProfilePadsWithHistory({a,b,c},{},nullptr,runtime);
    EXPECT_EQ(stats.stages_executed,3U);EXPECT_EQ(evicted.geometry_id,cold.geometry_id);
    size_t cancellation_checks=0;runtime.cancelled=[&](){return ++cancellation_checks>=3;};EXPECT_THROW(kernel.evaluateProfilePadsWithHistory({a,b,c},{},nullptr,runtime),std::runtime_error);
    runtime.cancelled={};c.pad_length=0;runtime.stage_keys.back()="invalid-tip";
    EXPECT_THROW(kernel.evaluateProfilePadsWithHistory({a,b,c},{},nullptr,runtime),std::invalid_argument);
    c.pad_length=20;runtime.stage_keys.back()="tip-from-16";kernel.set_runtime_cache_budget(128*1024*1024);
    EXPECT_EQ(kernel.evaluateProfilePadsWithHistory({a,b,c},{},nullptr,runtime).geometry_id,cold.geometry_id);
}

TEST(GeometryExchange, CompactCheckpointResumesButRebuildsPatternContext) {
    OcctKernel kernel;
    auto generator=[](const std::string& id,double x,double width,double length){
        ProfilePadSpec p;p.feature_id=id;p.body_id="body";p.profile_feature_id="sketch-"+id;
        p.regions={rectangular_region("region-"+id,x,x,x+width,x+width)};p.pad_length=length;return p;
    };
    const auto a=generator("base",0,20,5),b=generator("stem",5,10,15),c=generator("tip",7,6,20);
    PartRuntimeStats stats;PartRuntimeOptions runtime;runtime.stats=&stats;
    runtime.stage_keys={"compact-base","compact-stem"};
    kernel.evaluateProfilePadsWithHistory({a,b},{},nullptr,runtime);
    const auto prefix_bytes=kernel.runtime_cache_bytes();
    runtime.stage_keys.push_back("compact-tip");
    const auto accepted=kernel.evaluateProfilePadsWithHistory({a,b,c},{},nullptr,runtime);
    const auto full_tip_bytes=kernel.runtime_cache_bytes()-prefix_bytes;
    ASSERT_GT(full_tip_bytes,1U);
    kernel.set_runtime_cache_budget(full_tip_bytes-1);
    kernel.evaluateProfilePadsWithHistory({a,b,c},{},nullptr,runtime);
    const auto resumed=kernel.evaluateProfilePadsWithHistory({a,b,c},{},nullptr,runtime);
    ASSERT_EQ(stats.stages_reused,3U) << "compact accepted Tip must remain reusable";
    EXPECT_EQ(resumed.geometry_id,accepted.geometry_id);
    const auto d=generator("next",8,4,23);
    runtime.stage_keys.push_back("compact-next");
    kernel.evaluateProfilePadsWithHistory({a,b,c,d},{},nullptr,runtime);
    EXPECT_EQ(stats.stages_reused,3U);
    EXPECT_EQ(stats.stages_executed,1U);
    ProfilePadSpec pattern;pattern.feature_id="array";pattern.body_id="body";pattern.generator="SOLID_PATTERN";
    pattern.pattern_source_kind="GENERATOR_TOOL";pattern.pattern_source_feature_id="stem";
    pattern.pattern_placements={{0,{1,0,0,0,0,1,0,0,0,0,1,0}},{1,{1,0,0,25,0,1,0,0,0,0,1,0}}};
    runtime.stage_keys.push_back("compact-array");
    const auto rebuilt=kernel.evaluateProfilePadsWithHistory({a,b,c,d,pattern},{},nullptr,runtime);
    EXPECT_LT(stats.stages_reused,4U) << "Ordinary continuation cannot promote missing Pattern context";
    runtime.force_cold=true;
    const auto cold=kernel.evaluateProfilePadsWithHistory({a,b,c,d,pattern},{},nullptr,runtime);
    EXPECT_EQ(cold.geometry_id,rebuilt.geometry_id);
    EXPECT_EQ(cold.feature_results.back().topology_history.evidence_digest,rebuilt.feature_results.back().topology_history.evidence_digest);
}

} // namespace occccad::kernel

namespace occccad::kernel {
namespace {
TEST(GeometryExchange, ToPlaneExtrudeBuildsInclinedCapsWithHolesAndStableHistory) {
    OcctKernel kernel;
    ProfileCurveSpec outer;outer.entity_id="outer";outer.kind="CIRCLE";outer.radius=4;
    auto hole=outer;hole.entity_id="hole";hole.radius=2;hole.reversed=true;
    ProfileRegionSpec annulus;annulus.id="annulus";annulus.outer={"outer-loop",{outer}};annulus.holes={{"hole-loop",{hole}}};
    auto other=rectangular_region("other",10,-2,14,2);
    ProfilePadSpec pad;pad.feature_id="to-plane";pad.body_id="body";pad.profile_feature_id="sketch";
    pad.extent="TO_PLANE";pad.regions={annulus,other};pad.termination_origin={0,0,10};pad.termination_normal={-.25,0,1};
    for(bool reversed:{false,true}) {
        pad.reversed=reversed;pad.termination_origin.z=reversed?-10:10;
        pad.termination_normal.x=reversed?.25:-.25;
        const auto result=kernel.evaluateProfilePadsWithHistory({pad});
        EXPECT_NEAR(kernel.getVolume(result.geometry_id),120*3.14159265358979323846+16*13,1e-5);
        const auto topology=kernel.getTopology(result.geometry_id);
        ASSERT_EQ(result.feature_results.size(),1U);
        const auto& feature=result.feature_results.front();EXPECT_TRUE(feature.topology_history_complete);
        EXPECT_EQ(feature.semantic_outputs.size(),topology.face_count+topology.edge_count+topology.vertex_count);
        unsigned caps=0,ends=0;
        for(const auto& output:feature.semantic_outputs){
            if(output.semantic_ref.output_slot.rfind("END_CAP/",0)==0){++caps;EXPECT_EQ(output.evidence.geometry_type,"PLANE");EXPECT_GT((reversed?-1:1)*output.evidence.direction.z,.9);}
            if(output.semantic_ref.output_slot.rfind("END_BOUNDARY_FROM_PROFILE_EDGE/",0)==0)++ends;
        }
        EXPECT_EQ(caps,2U);EXPECT_GE(ends,6U);
        const auto cold=kernel.evaluateProfilePadsWithHistory({pad});
        EXPECT_EQ(kernel.serializeBrepr(cold.geometry_id),kernel.serializeBrepr(result.geometry_id));
    }
    pad.reversed=false;pad.regions={annulus};pad.termination_origin={0,0,10};pad.termination_normal={0,0,1};
    const auto parallel=kernel.evaluateProfilePadsWithHistory({pad});
    EXPECT_NEAR(kernel.getVolume(parallel.geometry_id),120*3.14159265358979323846,1e-5);
    auto base=pad;base.feature_id="base";base.extent="FINITE";base.pad_length=20;base.regions={rectangular_region("stock",-8,-8,8,8)};
    pad.body_operation="REMOVE";pad.input_feature_id="base";pad.termination_normal={-.25,0,1};
    const auto cut=kernel.evaluateProfilePadsWithHistory({base,pad});
    EXPECT_NEAR(kernel.getVolume(cut.geometry_id),256*20-120*3.14159265358979323846,1e-5);
}

TEST(GeometryExchange, ToPlaneRejectsInvalidDirectionAndNonPositiveRegionDistances) {
    OcctKernel kernel;ProfilePadSpec pad;pad.feature_id="to-plane";pad.body_id="body";pad.profile_feature_id="sketch";
    pad.extent="TO_PLANE";pad.regions={rectangular_region("region",-5,-5,5,5)};
    for(const auto& target:std::vector<std::pair<Vec3,Vec3>>{{{0,0,10},{1,0,0}},{{0,0,-2},{0,0,1}},{{0,0,0},{0,0,1}},{{0,0,1},{-1,0,1}},{{0,0,10},{0,0,0}}}) {
        pad.termination_origin=target.first;pad.termination_normal=target.second;
        EXPECT_THROW(kernel.evaluateProfilePadsWithHistory({pad}),std::exception);
    }
}

TEST(GeometryExchange, ExtrusionIndependentLimitsKeepCapsAndDraftHistory) {
    OcctKernel kernel;
    ProfilePadSpec pad;
    pad.feature_id = "extrusion";
    pad.body_id = "body";
    pad.profile_feature_id = "profile";
    pad.regions = {rectangular_region("region", -10, -10, 10, 10)};
    pad.extrusion_direction = {3, 0, 4};
    pad.pad_length = 10;
    pad.extent = "FINITE";
    const auto oblique = kernel.evaluateProfilePadsWithHistory({pad});
    const auto bounds = kernel.getBoundingBox(oblique.geometry_id);
    EXPECT_NEAR(bounds.max.z, 8, 1e-6);
    EXPECT_NEAR(bounds.max.x, 16, 1e-6);
    EXPECT_NEAR(kernel.getVolume(oblique.geometry_id), 3200, 1e-6);
    EXPECT_TRUE(oblique.feature_results.back().topology_history_complete);
    pad.extrusion_direction = {1, 0, 0};
    EXPECT_THROW(kernel.evaluateProfilePadsWithHistory({pad}), std::exception);

    pad.extrusion_direction = {0, 0, 1};
    pad.extent = "TO_PLANE";
    pad.termination_origin = {0, 0, 9};
    pad.termination_normal = {0.1, 0, 1};
    pad.end_offset = 1;
    pad.opposite_extent = "TO_PLANE";
    pad.opposite_origin = {0, 0, -5};
    pad.opposite_normal = {0, 0.1, 1};
    pad.opposite_offset = -1;
    const auto paired = kernel.evaluateProfilePadsWithHistory({pad});
    EXPECT_NEAR(kernel.getVolume(paired.geometry_id), 5600, 1e-6);
    const auto span = kernel.getBoundingBox(paired.geometry_id);
    EXPECT_NEAR(span.max.z, 11, 1e-6);
    EXPECT_NEAR(span.min.z, -5, 1e-6);
    const auto& result = paired.feature_results.back();
    EXPECT_TRUE(result.topology_history_complete);
    int starts = 0, ends = 0, faces = 0;
    for (const auto& output : result.semantic_outputs) {
        if (output.topology_type != PersistentTopologyType::face) continue;
        ++faces;
        starts += output.semantic_ref.output_slot.rfind("START_CAP/", 0) == 0;
        ends += output.semantic_ref.output_slot.rfind("END_CAP/", 0) == 0;
    }
    EXPECT_EQ(starts, 1);
    EXPECT_EQ(ends, 1);
    EXPECT_EQ(faces, 6);
    pad.opposite_origin = {0, 0, 4};
    EXPECT_THROW(kernel.evaluateProfilePadsWithHistory({pad}), std::exception);

    pad.extent = "FINITE";
    pad.opposite_extent.clear();
    pad.opposite_offset = pad.end_offset = 0;
    pad.extrusion_draft = std::atan(0.1);
    const auto drafted = kernel.evaluateProfilePadsWithHistory({pad});
    EXPECT_NEAR(kernel.getVolume(drafted.geometry_id), (400.0 + 360 + 324) * 10 / 3, 1e-6);
    EXPECT_TRUE(drafted.feature_results.back().topology_history_complete);
    pad.extrusion_draft = 2;
    EXPECT_THROW(kernel.evaluateProfilePadsWithHistory({pad}), std::exception);
}

TEST(GeometryExchange, ExtrudeOffsetsAndNextTerminationUseEntireExactProfile) {
    OcctKernel kernel;ProfilePadSpec stock;stock.feature_id="stock";stock.body_id="body";
    stock.profile_feature_id="stock-profile";stock.regions={rectangular_region("stock-region",-10,-10,10,10)};stock.pad_length=20;
    auto cut=stock;cut.feature_id="next-cut";cut.input_feature_id="stock";cut.profile_feature_id="cut-profile";
    cut.body_operation="REMOVE";cut.extent="TO_NEXT";cut.regions={rectangular_region("cut-region",-1,-1,1,1)};
    cut.plane_origin={0,0,5};cut.plane_normal={0,0,1};cut.plane_u_direction={1,0,0};
    const auto next=kernel.evaluateProfilePadsWithHistory({stock,cut});
    EXPECT_NEAR(kernel.getVolume(next.geometry_id),8000-4*15,1e-6);EXPECT_TRUE(next.feature_results.back().topology_history_complete);
    cut.start_offset=2;cut.end_offset=-3;
    const auto offset=kernel.evaluateProfilePadsWithHistory({stock,cut});
    EXPECT_NEAR(kernel.getVolume(offset.geometry_id),8000-4*10,1e-6);EXPECT_TRUE(offset.feature_results.back().topology_history_complete);
    const auto cold=kernel.evaluateProfilePadsWithHistory({stock,cut});EXPECT_EQ(kernel.serializeBrepr(offset.geometry_id),kernel.serializeBrepr(cold.geometry_id));
    cut.extent="TO_PLANE";cut.termination_origin={0,0,20};cut.termination_normal={0,0,1};
    const auto plane=kernel.evaluateProfilePadsWithHistory({stock,cut});EXPECT_NEAR(kernel.getVolume(plane.geometry_id),8000-4*10,1e-6);
    cut.extent="TO_NEXT";cut.regions={rectangular_region("partial",9,-1,11,1)};
    EXPECT_THROW(kernel.evaluateProfilePadsWithHistory({stock,cut}),std::exception);
    cut.regions={rectangular_region("crossing",-1,-1,1,1)};cut.start_offset=0;cut.end_offset=0;cut.plane_origin.z=25;
    EXPECT_THROW(kernel.evaluateProfilePadsWithHistory({stock,cut}),std::exception);
    auto finite=stock;finite.start_offset=-4;const auto shifted=kernel.evaluateProfilePadsWithHistory({finite});
    EXPECT_NEAR(kernel.getVolume(shifted.geometry_id),8000,1e-6);EXPECT_NEAR(kernel.getBoundingBox(shifted.geometry_id).min.z,-4,1e-6);
}

TEST(GeometryExchange, ToSurfaceUsesImmutableSelectedUnderlyingCylinderAndNaming) {
    OcctKernel kernel;ProfilePadSpec cylinder;cylinder.feature_id="cylinder";cylinder.body_id="source-body";cylinder.profile_feature_id="axis-profile";
    cylinder.generator="REVOLVE";cylinder.revolve_angle=2*3.14159265358979323846;cylinder.axis_start={-1,0};cylinder.axis_end={21,0};
    cylinder.regions={rectangular_region("axial-region",0,0,20,10)};
    const auto source=kernel.evaluateProfilePadsWithHistory({cylinder});BodyToolInput snapshot;snapshot.body_id="source-body";snapshot.feature_id="cylinder";
    snapshot.geometry_id=source.geometry_id;snapshot.brep=kernel.serializeBrepr(source.geometry_id);
    FeatureTopologyRef surface;
    for(const auto& output:source.feature_results.back().semantic_outputs) {
        snapshot.topology.push_back({output.semantic_ref.feature_id,output.semantic_ref.output_slot,output.semantic_ref.source_ids,
            output.topology_type==PersistentTopologyType::face?TopologyType::FACE:output.topology_type==PersistentTopologyType::edge?TopologyType::EDGE:TopologyType::VERTEX,output.local_id});
        if(output.evidence.geometry_type=="CYLINDER")surface={output.semantic_ref.feature_id,output.semantic_ref.output_slot,output.semantic_ref.source_ids};
    }
    ASSERT_FALSE(surface.feature_id.empty());
    ProfilePadSpec pad;pad.feature_id="curved-end";pad.body_id="body";pad.body_operation="NEW_BODY";pad.profile_feature_id="profile";
    pad.regions={rectangular_region("region",2,-2,4,2)};pad.plane_origin={0,0,-20};pad.plane_normal={0,0,1};pad.plane_u_direction={1,0,0};
    pad.extent="TO_SURFACE";pad.termination_surface=surface;pad.tools={snapshot};
    const auto result=kernel.evaluateProfilePadsWithHistory({pad});
    const double circular_area=2*(2*std::sqrt(96.0)+100*std::asin(.2));
    EXPECT_NEAR(kernel.getVolume(result.geometry_id),160-circular_area,1e-5);
    bool cap=false;for(const auto& output:result.feature_results.back().semantic_outputs)if(output.semantic_ref.output_slot.rfind("END_CAP/",0)==0){cap=true;EXPECT_EQ(output.evidence.geometry_type,"CYLINDER");}
    EXPECT_TRUE(cap);EXPECT_TRUE(result.feature_results.back().topology_history_complete);
    pad.end_offset=2;const auto offset=kernel.evaluateProfilePadsWithHistory({pad});EXPECT_NEAR(kernel.getVolume(offset.geometry_id),176-circular_area,1e-5);
    pad.tools[0].topology.pop_back();EXPECT_THROW(kernel.evaluateProfilePadsWithHistory({pad}),std::exception);pad.tools={snapshot};
    pad.termination_surface.output_slot="missing";EXPECT_THROW(kernel.evaluateProfilePadsWithHistory({pad}),std::exception);
}

TEST(GeometryExchange, ToSurfacePlaneExtendsBeyondFiniteFaceBoundary) {
    OcctKernel kernel;ProfilePadSpec source;source.feature_id="inclined-source";source.body_id="source-body";source.profile_feature_id="source-sketch";
    source.regions={rectangular_region("source-region",-2,-2,2,2)};source.extent="TO_PLANE";source.termination_origin={0,0,10};source.termination_normal={-.25,0,1};
    const auto evaluated=kernel.evaluateProfilePadsWithHistory({source});BodyToolInput snapshot;snapshot.body_id=source.body_id;snapshot.feature_id=source.feature_id;snapshot.geometry_id=evaluated.geometry_id;snapshot.brep=kernel.serializeBrepr(evaluated.geometry_id);
    FeatureTopologyRef surface;
    for(const auto& o:evaluated.feature_results.back().semantic_outputs) {
        snapshot.topology.push_back({o.semantic_ref.feature_id,o.semantic_ref.output_slot,o.semantic_ref.source_ids,o.topology_type==PersistentTopologyType::face?TopologyType::FACE:o.topology_type==PersistentTopologyType::edge?TopologyType::EDGE:TopologyType::VERTEX,o.local_id});
        if(o.semantic_ref.output_slot.rfind("END_CAP/",0)==0)surface={o.semantic_ref.feature_id,o.semantic_ref.output_slot,o.semantic_ref.source_ids};
    }
    ProfilePadSpec pad;pad.feature_id="far-profile";pad.body_id="body";pad.profile_feature_id="far-sketch";pad.regions={rectangular_region("far-region",20,-1,22,1)};pad.extent="TO_SURFACE";pad.termination_surface=surface;pad.tools={snapshot};
    const auto result=kernel.evaluateProfilePadsWithHistory({pad});EXPECT_NEAR(kernel.getVolume(result.geometry_id),4*15.25,1e-6);EXPECT_TRUE(result.feature_results.back().topology_history_complete);
}

} // namespace
} // namespace occccad::kernel

namespace occccad::kernel { namespace {
TEST(GeometryExchange, HoleBlindAndDirectionalThroughPreserveOppositeMaterialAndHistory) {
    OcctKernel kernel;
    ProfilePadSpec stock;stock.feature_id="stock";stock.body_id="body";stock.profile_feature_id="stock-sketch";
    stock.regions={rectangular_region("base",-10,-10,10,10)};stock.pad_length=20;
    ProfileCurveSpec circle;circle.entity_id="location-point";circle.kind="CIRCLE";circle.radius=2;
    ProfilePadSpec hole;hole.feature_id="hole";hole.body_id="body";hole.input_feature_id="stock";hole.profile_feature_id="location-sketch";
    hole.generator="HOLE";hole.body_operation="REMOVE";hole.extent="BLIND";hole.pad_length=4;
    hole.plane_origin={0,0,10};hole.plane_normal={0,0,1};hole.plane_u_direction={1,0,0};
    hole.regions={{"hole-region",{"point-loop",{circle}},{}}};
    for(bool reversed:{false,true})for(bool through:{false,true}) {
        hole.reversed=reversed;hole.extent=through?"THROUGH_ALL":"BLIND";
        const auto result=kernel.evaluateProfilePadsWithHistory({stock,hole});
        EXPECT_NEAR(kernel.getVolume(result.geometry_id),8000-4*3.141592653589793*(through?10:4),1e-5);
        const auto topology=kernel.getTopology(result.geometry_id);const auto& tip=result.feature_results.back();
        ASSERT_TRUE(tip.topology_history_complete);EXPECT_EQ(tip.semantic_outputs.size(),topology.face_count+topology.edge_count+topology.vertex_count);
        bool wall=false,bottom=false,mouth=false;
        for(const auto& o:tip.semantic_outputs)if(o.semantic_ref.feature_id=="hole"){
            if(o.evidence.geometry_type=="CYLINDER")wall=true;
            if(o.semantic_ref.output_slot.rfind("END_CAP/",0)==0)bottom=true;
            if(o.semantic_ref.output_slot.rfind("START_BOUNDARY_FROM_PROFILE_EDGE/",0)==0)mouth=true;
        }
        EXPECT_TRUE(wall);EXPECT_TRUE(mouth);EXPECT_EQ(bottom,!through);
        const auto cold=kernel.evaluateProfilePadsWithHistory({stock,hole});EXPECT_EQ(kernel.serializeBrepr(result.geometry_id),kernel.serializeBrepr(cold.geometry_id));
        // A second blind cut on the opposite half must still remove all its material.
        auto probe=hole;probe.feature_id="opposite-probe";probe.input_feature_id="hole";probe.reversed=!reversed;probe.extent="BLIND";probe.pad_length=3;
        const auto opposite=kernel.evaluateProfilePadsWithHistory({stock,hole,probe});
        EXPECT_NEAR(kernel.getVolume(opposite.geometry_id),kernel.getVolume(result.geometry_id)-12*3.141592653589793,1e-5);
    }
    hole.extent="BLIND";hole.pad_length=0;EXPECT_THROW(kernel.evaluateProfilePadsWithHistory({stock,hole}),std::exception);
    hole.pad_length=4;hole.plane_origin={50,0,10};EXPECT_THROW(kernel.evaluateProfilePadsWithHistory({stock,hole}),std::exception);
    hole.extent="THROUGH_ALL";hole.reversed=false;hole.plane_origin={0,0,30};EXPECT_THROW(kernel.evaluateProfilePadsWithHistory({stock,hole}),std::exception);
}
} }

namespace occccad::kernel {
TEST(GeometryExchange, MirrorOfMirrorPreservesSignedToolAndAllFourMembers) {
    for (const auto operation : {std::string("ADD"),std::string("REMOVE")}) {
        OcctKernel kernel;
        ProfilePadSpec base;base.feature_id="plate";base.body_id="body";base.profile_feature_id="plate-sketch";
        base.regions={rectangular_region("plate-region",-30,-30,30,30)};base.pad_length=10;
        ProfilePadSpec seed;seed.feature_id="seed";seed.body_id="body";seed.profile_feature_id="seed-sketch";
        seed.pad_length=10;seed.body_operation=operation;seed.plane="CUSTOM";seed.plane_normal={0,0,1};seed.plane_u_direction={1,0,0};seed.plane_origin={0,0,operation=="ADD"?10.:0.};
        ProfileCurveSpec circle;circle.entity_id="circle";circle.kind="CIRCLE";circle.center={10,10};circle.radius=2;
        ProfileRegionSpec region;region.id="seed-region";region.outer={"seed-loop",{circle}};seed.regions={region};
        const std::array<double,12> identity={1,0,0,0,0,1,0,0,0,0,1,0},x={-1,0,0,0,0,1,0,0,0,0,1,0},y={1,0,0,0,0,-1,0,0,0,0,1,0};
        auto mirror=[&](std::string id,std::string source,const auto& matrix){ProfilePadSpec p;p.feature_id=id;p.body_id="body";p.generator="SOLID_PATTERN";p.body_operation=operation;p.pattern_source_kind="GENERATOR_TOOL";p.pattern_source_feature_id=source;p.pattern_placements={{0,identity},{1,matrix}};return p;};
        auto first=mirror("mirror-1","seed",x),second=mirror("mirror-2","seed",y),third=mirror("mirror-3","mirror-2",x);
        const auto one=kernel.evaluateProfilePadsWithHistory({base,seed,first,second});
        const auto all=kernel.evaluateProfilePadsWithHistory({base,seed,first,second,third});
        const double signed_volume=(operation=="ADD"?1.:-1.)*3.14159265358979323846*4*10;
        EXPECT_NEAR(kernel.getVolume(one.geometry_id),36000+3*signed_volume,1e-5);
        EXPECT_NEAR(kernel.getVolume(all.geometry_id),36000+4*signed_volume,1e-5);
        const auto& last=all.feature_results.back();ASSERT_TRUE(last.topology_history_complete);
        EXPECT_TRUE(std::any_of(last.topology_history.lineage.begin(),last.topology_history.lineage.end(),[](const auto& l){return l.result.feature_id=="mirror-3"&&l.result.output_slot.find("MEMBER/1/")==0&&std::any_of(l.sources.begin(),l.sources.end(),[](const auto& s){return s.feature_id=="mirror-2";});}));
        OcctKernel cold;const auto rebuilt=cold.evaluateProfilePadsWithHistory({base,seed,first,second,third});
        EXPECT_NEAR(cold.getVolume(rebuilt.geometry_id),kernel.getVolume(all.geometry_id),1e-8);
        EXPECT_EQ(rebuilt.feature_results.back().topology_history.evidence_digest,last.topology_history.evidence_digest);
        auto multi=mirror("multi","seed",identity);
        auto shifted=identity;shifted[7]=12.;multi.pattern_placements={{0,identity},{1,shifted}};
        multi.additional_pattern_sources={{"mirror-1","GENERATOR_TOOL",""}};
        const auto selected=kernel.evaluateProfilePadsWithHistory({base,seed,first,second,third,multi});
        EXPECT_NEAR(kernel.getVolume(selected.geometry_id),36000+6*signed_volume,1e-5);
        ASSERT_TRUE(selected.feature_results.back().topology_history_complete);
        OcctKernel multi_cold;const auto selected_cold=multi_cold.evaluateProfilePadsWithHistory({base,seed,first,second,third,multi});
        EXPECT_NEAR(multi_cold.getVolume(selected_cold.geometry_id),kernel.getVolume(selected.geometry_id),1e-8);
        EXPECT_EQ(selected_cold.feature_results.back().topology_history.evidence_digest,selected.feature_results.back().topology_history.evidence_digest);
        // Explicit Body-stage copying keeps its accepted additive semantics.
        third.pattern_source_kind="BODY_STAGE";third.body_operation="ADD";
        const auto body_copy=kernel.evaluateProfilePadsWithHistory({base,seed,first,second,third});
        if(operation=="REMOVE")EXPECT_GT(kernel.getVolume(body_copy.geometry_id),kernel.getVolume(one.geometry_id));
    }
}
} // namespace occccad::kernel

namespace occccad::kernel {
TEST(GeometryExchange, BooleanCellsSelectIndependentSameMembershipVolumesAndRebuild) {
 OcctKernel kernel;
 ProfilePadSpec base;base.feature_id="base";base.body_id="target";base.profile_feature_id="base-sketch";base.regions={rectangular_region("base-region",0,0,30,10)};base.pad_length=10;
 auto cutter=base;cutter.feature_id="cutter";cutter.body_id="tool";cutter.profile_feature_id="tool-sketch";cutter.regions={rectangular_region("cut-region",10,-5,20,15)};
 auto source=[&](const ProfilePadSpec& spec){auto e=kernel.evaluateProfilePadsWithHistory({spec});BodyToolInput input;input.body_id=spec.body_id;input.feature_id=spec.feature_id;input.geometry_id=e.geometry_id;input.brep=kernel.serializeBrepr(e.geometry_id);for(const auto& out:e.feature_results.back().semantic_outputs){const auto& r=out.semantic_ref;input.topology.push_back({r.feature_id,r.output_slot,r.source_ids,out.topology_type==PersistentTopologyType::face?TopologyType::FACE:out.topology_type==PersistentTopologyType::edge?TopologyType::EDGE:TopologyType::VERTEX,out.local_id});}return input;};
 const auto target=source(base),tool=source(cutter);const auto cells=kernel.analyze_boolean_regions(target,tool);
 std::vector<BooleanRegionRef> retained;for(const auto& c:cells)if(c.in_target&&!c.in_tool){retained.push_back(c.reference);EXPECT_NEAR(kernel.getVolume(c.geometry_id),1000,1e-6);}
 ASSERT_EQ(retained.size(),2);EXPECT_NE(retained[0].boundary,retained[1].boundary);
 ProfilePadSpec op;op.feature_id="boolean";op.body_id=base.body_id;op.input_feature_id=base.feature_id;op.generator="BOOLEAN";op.body_operation="REMOVE";op.tools={tool};op.explicit_boolean_regions=true;
 for(const auto& ref:retained){op.boolean_regions={ref};auto e=kernel.evaluateProfilePadsWithHistory({base,op});EXPECT_NEAR(kernel.getVolume(e.geometry_id),1000,1e-6);EXPECT_TRUE(e.feature_results.back().topology_history_complete);EXPECT_GT(std::count_if(e.feature_results.back().topology_history.lineage.begin(),e.feature_results.back().topology_history.lineage.end(),[](const auto& item){return item.kind==TopologyLineageKind::unchanged;}),0);OcctKernel cold;auto rebuilt=cold.evaluateProfilePadsWithHistory({base,op});EXPECT_EQ(e.geometry_id,rebuilt.geometry_id);EXPECT_EQ(e.feature_results.back().topology_history.evidence_digest,rebuilt.feature_results.back().topology_history.evidence_digest);}
 op.boolean_regions=retained;auto disconnected=kernel.evaluateProfilePadsWithHistory({base,op});EXPECT_EQ(kernel.getTopology(disconnected.geometry_id).solid_count,2);std::reverse(op.boolean_regions.begin(),op.boolean_regions.end());auto reordered=kernel.evaluateProfilePadsWithHistory({base,op});EXPECT_EQ(disconnected.geometry_id,reordered.geometry_id);EXPECT_EQ(disconnected.feature_results.back().topology_history.evidence_digest,reordered.feature_results.back().topology_history.evidence_digest);
 op.boolean_regions={};EXPECT_THROW(kernel.evaluateProfilePadsWithHistory({base,op}),std::invalid_argument);
 op.boolean_regions={retained[0]};op.boolean_regions[0].boundary={"missing"};op.boolean_regions[0].input_digest="changed";EXPECT_THROW(kernel.evaluateProfilePadsWithHistory({base,op}),std::invalid_argument);
 // A dimension-only update keeps the exact source-boundary correspondence.
 op.boolean_regions={retained[0]};base.pad_length=15;cutter.pad_length=15;op.tools={source(cutter)};auto resized=kernel.evaluateProfilePadsWithHistory({base,op});EXPECT_NEAR(kernel.getVolume(resized.geometry_id),1500,1e-6);
}
TEST(GeometryExchange, BooleanCellsAnalysisSurvivesContainedNoChangeAndEmptyResult) {
 OcctKernel kernel;
 ProfilePadSpec base;base.feature_id="base";base.body_id="target";base.profile_feature_id="sketch";base.regions={rectangular_region("base-region",0,0,20,20)};base.pad_length=20;
 auto tool=base;tool.feature_id="tool";tool.body_id="tool-body";tool.profile_feature_id="tool-sketch";tool.regions={rectangular_region("tool-region",5,5,15,15)};tool.pad_length=10;tool.plane_origin={0,0,5};tool.plane_normal={0,0,1};tool.plane_u_direction={1,0,0};
 auto source=[&](const ProfilePadSpec& spec){auto e=kernel.evaluateProfilePadsWithHistory({spec});BodyToolInput v;v.body_id=spec.body_id;v.feature_id=spec.feature_id;v.geometry_id=e.geometry_id;v.brep=kernel.serializeBrepr(e.geometry_id);for(const auto& out:e.feature_results.back().semantic_outputs){const auto& r=out.semantic_ref;v.topology.push_back({r.feature_id,r.output_slot,r.source_ids,out.topology_type==PersistentTopologyType::face?TopologyType::FACE:out.topology_type==PersistentTopologyType::edge?TopologyType::EDGE:TopologyType::VERTEX,out.local_id});}return v;};
 const auto a=source(base),b=source(tool);auto cells=kernel.analyze_boolean_regions(a,b);ASSERT_EQ(cells.size(),2);
 ProfilePadSpec op;op.feature_id="boolean";op.body_id=base.body_id;op.generator="BOOLEAN";op.input_feature_id=base.feature_id;op.body_operation="ADD";op.tools={b};
 EXPECT_THROW(kernel.evaluateProfilePadsWithHistory({base,op}),std::invalid_argument);
 op.explicit_boolean_regions=true;for(const auto& c:cells)if(c.in_target&&!c.in_tool)op.boolean_regions={c.reference};auto result=kernel.evaluateProfilePadsWithHistory({base,op});EXPECT_NEAR(kernel.getVolume(result.geometry_id),7000,1e-6);
 op.body_operation="INTERSECT";op.boolean_regions.clear();for(const auto& c:cells)if(c.in_target&&c.in_tool)op.boolean_regions.push_back(c.reference);EXPECT_NEAR(kernel.getVolume(kernel.evaluateProfilePadsWithHistory({base,op}).geometry_id),1000,1e-6);
}
TEST(GeometryExchange, BooleanCellAssemblyRemovesInternalBoundariesAndKeepsEmptyAnalysis) {
 OcctKernel kernel;
 ProfilePadSpec base;base.feature_id="base";base.body_id="target";base.profile_feature_id="sketch";base.regions={rectangular_region("base",0,0,30,10)};base.pad_length=10;
 auto tool=base;tool.feature_id="tool";tool.body_id="tool-body";tool.profile_feature_id="tool-sketch";tool.regions={rectangular_region("tool",10,-5,20,15)};tool.pad_length=20;
 auto source=[&](const ProfilePadSpec& spec){auto e=kernel.evaluateProfilePadsWithHistory({spec});BodyToolInput v;v.body_id=spec.body_id;v.feature_id=spec.feature_id;v.geometry_id=e.geometry_id;v.brep=kernel.serializeBrepr(e.geometry_id);for(const auto& out:e.feature_results.back().semantic_outputs){const auto& r=out.semantic_ref;v.topology.push_back({r.feature_id,r.output_slot,r.source_ids,out.topology_type==PersistentTopologyType::face?TopologyType::FACE:out.topology_type==PersistentTopologyType::edge?TopologyType::EDGE:TopologyType::VERTEX,out.local_id});}return v;};
 const auto target=source(base),cutter=source(tool);const auto cells=kernel.analyze_boolean_regions(target,cutter);
 ProfilePadSpec op;op.feature_id="boolean";op.body_id=base.body_id;op.generator="BOOLEAN";op.input_feature_id=base.feature_id;op.body_operation="ADD";op.tools={cutter};
 const auto ordinary=kernel.evaluateProfilePadsWithHistory({base,op});op.explicit_boolean_regions=true;for(const auto& c:cells)op.boolean_regions.push_back(c.reference);
 const auto selected=kernel.evaluateProfilePadsWithHistory({base,op});EXPECT_NEAR(kernel.getVolume(selected.geometry_id),6000,1e-6);EXPECT_EQ(kernel.getTopology(selected.geometry_id).face_count,kernel.getTopology(ordinary.geometry_id).face_count);
 for(const auto& c:cells)if(c.in_target&&!c.in_tool){op.boolean_regions.erase(std::remove_if(op.boolean_regions.begin(),op.boolean_regions.end(),[&](const auto& ref){return ref.cell_digest==c.reference.cell_digest;}),op.boolean_regions.end());break;}
 EXPECT_NEAR(kernel.getVolume(kernel.evaluateProfilePadsWithHistory({base,op}).geometry_id),5000,1e-6);
 tool.regions={rectangular_region("tool",-5,-5,35,15)};tool.pad_length=20;tool.plane_origin={0,0,-5};tool.plane_normal={0,0,1};tool.plane_u_direction={1,0,0};
 const auto enclosing=source(tool);const auto empty_candidates=kernel.analyze_boolean_regions(target,enclosing);
 ASSERT_FALSE(empty_candidates.empty());EXPECT_EQ(std::count_if(empty_candidates.begin(),empty_candidates.end(),[](const auto& c){return c.in_target&&!c.in_tool;}),0);
 op.tools={enclosing};op.body_operation="REMOVE";op.explicit_boolean_regions=false;op.boolean_regions.clear();EXPECT_THROW(kernel.evaluateProfilePadsWithHistory({base,op}),std::invalid_argument);
}

}

namespace occccad::kernel {
namespace {
Vec3 queried_centroid(OcctKernel& kernel,const GeometryId& geometry,const SemanticTopologyOutput& output) {
    if(output.topology_type==PersistentTopologyType::vertex)return output.evidence.origin;
    if(output.topology_type==PersistentTopologyType::edge) {
        const auto bytes=kernel.serializeBrepr(geometry);std::istringstream encoded(std::string(bytes.begin(),bytes.end()));
        TopoDS_Shape shape;BRep_Builder builder;BRepTools::Read(shape,encoded,builder);
        TopTools_IndexedMapOfShape edges;TopExp::MapShapes(shape,TopAbs_EDGE,edges);
        BRepAdaptor_Curve curve(TopoDS::Edge(edges(static_cast<int>(output.local_id))));
        const auto p=curve.Value((curve.FirstParameter()+curve.LastParameter())*.5);
        return {p.X(),p.Y(),p.Z()};
    }
    const auto& info=kernel.getTopologyProperties(geometry,output.topology_type==PersistentTopologyType::face?"FACE":"EDGE",output.local_id);
    const auto face=std::find_if(info.faces.begin(),info.faces.end(),[&](const auto& value){return value.local_id==output.local_id;});
    if(face==info.faces.end())throw std::runtime_error("missing requested face");
    const auto& properties=face->properties;
    for(const auto& property:properties)if(property.name=="centroid"||property.name=="snapCenter")return property.vector_value;
    throw std::runtime_error("missing explicitly requested centroid");
}
}
TEST(GeometryExchange, ShellSeparatesGeneratedInteriorFromRetainedOuterTopology) {
    for (bool round : {false, true}) {
        SCOPED_TRACE(round);
        OcctKernel kernel;
        ProfilePadSpec base;
        base.feature_id = "base";
        base.body_id = "body";
        base.profile_feature_id = "sketch";
        base.pad_length = 20;
        if (round) {
            ProfileCurveSpec circle;
            circle.entity_id = "circle";
            circle.kind = "CIRCLE";
            circle.radius = 10;
            ProfileRegionSpec region;
            region.id = "region";
            region.outer.id = "loop";
            region.outer.curves = {circle};
            base.regions = {region};
        } else
            base.regions = {rectangular_region("region", -10, -10, 10, 10)};
        const auto upstream = kernel.evaluateProfilePadsWithHistory({base});
        ProfilePadSpec shell;
        shell.feature_id = "shell";
        shell.body_id = "body";
        shell.input_feature_id = "base";
        shell.generator = "SHELL";
        shell.pad_length = 1;
        for (const auto& out : upstream.feature_results.back().semantic_outputs)
            if (out.topology_type == PersistentTopologyType::face &&
                out.semantic_ref.output_slot.find("END_CAP/") == 0)
                shell.selections.push_back({out.semantic_ref.feature_id,
                                            out.semantic_ref.output_slot,
                                            out.semantic_ref.source_ids});
        const auto result = kernel.evaluateProfilePadsWithHistory({base, shell});
        int innerFaces = 0, outerEdges = 0;
        for (const auto& out : result.feature_results.back().semantic_outputs) {
            const auto& e = out.evidence;
            const auto p = queried_centroid(kernel,result.geometry_id,out);
            if (out.topology_type == PersistentTopologyType::face) {
                const bool inner = round ? (e.radius_mm && std::abs(*e.radius_mm - 9) < 1e-6) ||
                                               std::abs(p.z - 1) < 1e-6
                                         : std::abs(std::abs(p.x) - 9) < 1e-6 ||
                                               std::abs(std::abs(p.y) - 9) < 1e-6 ||
                                               std::abs(p.z - 1) < 1e-6;
                EXPECT_EQ(out.semantic_ref.feature_id, inner ? "shell" : "base")
                    << out.semantic_ref.output_slot;
                if (inner)
                    ++innerFaces;
            }
            if (out.topology_type == PersistentTopologyType::edge) {
                const bool outer =
                    round ? e.radius_mm && std::abs(*e.radius_mm - 10) < 1e-6
                          : (std::abs(p.x) <= 10 + 1e-6 && std::abs(p.y) <= 10 + 1e-6 &&
                             (std::abs(std::abs(p.x) - 10) < 1e-6 ||
                              std::abs(std::abs(p.y) - 10) < 1e-6));
                if (outer) {
                    ++outerEdges;
                    EXPECT_EQ(out.semantic_ref.feature_id, "base") << out.semantic_ref.output_slot;
                }
            }
        }
        EXPECT_EQ(innerFaces, round ? 2 : 5);
        EXPECT_GT(outerEdges, 0);
        OcctKernel cold;
        const auto rebuilt = cold.evaluateProfilePadsWithHistory({base, shell});
        EXPECT_EQ(result.feature_results.back().topology_history.evidence_digest,
                  rebuilt.feature_results.back().topology_history.evidence_digest);
        EXPECT_TRUE(result.feature_results.back().topology_history_complete);
    }
}
}  // namespace occccad::kernel

namespace occccad::kernel {
TEST(GeometryExchange, ShellWallBranchesPreserveOuterTopologyOnLoft) {
    OSD_Parallel::SetUseOcctThreads(Standard_True);
    OSD_ThreadPool::DefaultPool(4)->SetNbDefaultThreadsToLaunch(4);
    OcctKernel kernel;
    ProfilePadSpec loft;
    loft.feature_id = "loft";
    loft.body_id = "body";
    loft.generator = "LOFT";
    LoftSectionSpec bottom;
    bottom.sketch_id = "rectangle";
    bottom.normal = {0, 0, 1};
    bottom.u_direction = {1, 0, 0};
    bottom.region = rectangular_region("rectangle", -82.8172482034993, -87.47795914135841,
                                       111.25953546530698, 69.55214784189991);
    bottom.seam_entity_id = bottom.region.outer.curves.front().entity_id;
    auto top = bottom;
    top.sketch_id = "circle";
    top.origin = {0, 0, 100};
    ProfileCurveSpec circle;
    circle.entity_id = "circle-edge";
    circle.kind = "CIRCLE";
    circle.radius = 90;
    top.region.id = "circle";
    top.region.outer = {"circle-loop", {circle}};
    top.seam_entity_id = circle.entity_id;
    loft.sections = {bottom, top};
    const auto upstream = kernel.evaluateProfilePadsWithHistory({loft});
    ProfilePadSpec shell;
    shell.feature_id = "shell";
    shell.body_id = "body";
    shell.input_feature_id = "loft";
    shell.generator = "SHELL";
    shell.pad_length = 1;
    for (const auto& out : upstream.feature_results.back().semantic_outputs)
        if (out.semantic_ref.output_slot == "LOFT_END_CAP")
            shell.selections.push_back({out.semantic_ref.feature_id, out.semantic_ref.output_slot,
                                        out.semantic_ref.source_ids});
    ASSERT_EQ(shell.selections.size(), 1);
    const auto result = kernel.evaluateProfilePadsWithHistory({loft, shell});
    for (const auto& original : upstream.feature_results.back().semantic_outputs) {
        if (original.topology_type != PersistentTopologyType::edge)
            continue;
        const auto& outputs = result.feature_results.back().semantic_outputs;
        EXPECT_NE(std::find_if(
                      outputs.begin(), outputs.end(),
                      [&](const auto& out) {
                          return out.semantic_ref.feature_id == original.semantic_ref.feature_id &&
                                 out.semantic_ref.output_slot ==
                                     original.semantic_ref.output_slot &&
                                 out.semantic_ref.source_ids == original.semantic_ref.source_ids;
                      }),
                  outputs.end())
            << original.semantic_ref.output_slot;
    }
    EXPECT_TRUE(result.feature_results.back().topology_history_complete);
}
}  // namespace occccad::kernel

namespace occccad::kernel {
TEST(GeometryExchange, ShellCopyHistoryRetainsModifiedImageWhenGeneratedImageWasRemoved) {
    const auto original = BRepBuilderAPI_MakeEdge(gp_Pnt(0, 0, 0), gp_Pnt(10, 0, 0)).Shape();
    BRepBuilderAPI_Copy first(original), second(first.Shape());
    const auto source = first.Shape(), live = second.Shape(),
               generated = BRepBuilderAPI_MakeVertex(gp_Pnt(0, 1, 0)).Shape();
    Handle(BRepTools_History) inner = new BRepTools_History(), later = new BRepTools_History();
    inner->AddModified(source, live);
    inner->AddGenerated(source, generated);
    later->Remove(generated);
    inner->Merge(later);
    ASSERT_TRUE(inner->IsRemoved(source));
    ASSERT_TRUE(inner->Modified(source).Contains(live));
    const auto resolved = detail::shell_result_history(source, live, inner);
    EXPECT_FALSE(resolved->IsRemoved(source));
    EXPECT_TRUE(resolved->Modified(source).Contains(live));
    EXPECT_TRUE(resolved->Generated(source).IsEmpty());
    TopTools_ListOfShape arguments;
    arguments.Append(original);
    Handle(BRepTools_History) outer = new BRepTools_History(arguments, first);
    outer->Merge(resolved);
    EXPECT_TRUE(outer->Modified(original).Contains(live));
    EXPECT_FALSE(outer->IsRemoved(original));
}
}  // namespace occccad::kernel

namespace occccad::kernel {
TEST(GeometryExchange, HoleCounterboreAndCountersinkExactRolesAndDirectionalExtent) {
    for (const std::string kind : {"COUNTERBORE", "COUNTERSINK"})
        for (bool reverse : {false, true})
            for (bool through : {false, true}) {
                SCOPED_TRACE(kind + std::to_string(reverse) + std::to_string(through));
                OcctKernel kernel;
                ProfilePadSpec stock;
                stock.feature_id = "stock";
                stock.body_id = "body";
                stock.profile_feature_id = "stock-sketch";
                stock.regions = {rectangular_region("stock-region", -10, -10, 10, 10)};
                stock.pad_length = 20;
                ProfilePadSpec hole;
                hole.feature_id = "hole";
                hole.body_id = "body";
                hole.profile_feature_id = "point-sketch";
                hole.input_feature_id = "stock";
                hole.generator = "HOLE";
                hole.body_operation = "REMOVE";
                hole.extent = through ? "THROUGH_ALL" : "BLIND";
                hole.pad_length = 8;
                hole.hole_kind = kind;
                hole.recess_diameter = 8;
                hole.recess_depth = 3;
                hole.countersink_angle = 3.14159265358979323846 / 2;
                hole.reversed = reverse;
                hole.plane_origin = {0, 0, 10};
                hole.plane_normal = {0, 0, 1};
                hole.plane_u_direction = {1, 0, 0};
                ProfileCurveSpec circle;
                circle.entity_id = "point";
                circle.kind = "CIRCLE";
                circle.radius = 2;
                hole.regions = {{"hole-region", {"hole-loop", {circle}}, {}}};
                const auto result = kernel.evaluateProfilePadsWithHistory({stock, hole});
                const double extra = kind == "COUNTERBORE" ? 36. : 32. / 3.;
                EXPECT_NEAR(kernel.getVolume(result.geometry_id),
                            8000 - 3.14159265358979323846 * (4 * (through ? 10 : 8) + extra), 1e-5);
                const auto& outputs = result.feature_results.back().semantic_outputs;
                const auto has = [&](const std::string& slot) {
                    return std::any_of(outputs.begin(), outputs.end(), [&](const auto& out) {
                        return out.semantic_ref.feature_id == "hole" &&
                               out.semantic_ref.output_slot == slot;
                    });
                };
                EXPECT_TRUE(has("SIDE_FROM_PROFILE_EDGE/point"));
                EXPECT_TRUE(has("HOLE_" + kind + (kind == "COUNTERBORE" ? "_WALL" : "_CONE")));
                EXPECT_EQ(has("HOLE_COUNTERBORE_SHOULDER"), kind == "COUNTERBORE");
                EXPECT_TRUE(has("HOLE_" + kind + "_MOUTH"));
                EXPECT_TRUE(result.feature_results.back().topology_history_complete);
                OcctKernel cold;
                const auto rebuilt = cold.evaluateProfilePadsWithHistory({stock, hole});
                EXPECT_EQ(result.geometry_id, rebuilt.geometry_id);
                EXPECT_EQ(result.feature_results.back().topology_history.evidence_digest,
                          rebuilt.feature_results.back().topology_history.evidence_digest);
                for (int invalid = 0; invalid < 3; ++invalid) {
                    auto wrong = hole;
                    if (invalid == 0)
                        wrong.recess_diameter = 3;
                    else if (invalid == 1) {
                        wrong.extent = "BLIND";
                        wrong.pad_length = 1;
                    } else if (kind == "COUNTERBORE")
                        wrong.recess_depth = 0;
                    else
                        wrong.countersink_angle = 3.14159265358979323846;
                    EXPECT_THROW(kernel.evaluateProfilePadsWithHistory({stock, wrong}),
                                 std::invalid_argument);
                }
            }
}
}  // namespace occccad::kernel

namespace occccad::kernel {
TEST(GeometryExchange, HoleRecessRolesRetainSketchPointScope) {
    OcctKernel kernel;
    ProfilePadSpec stock;
    stock.feature_id = "stock";
    stock.body_id = "body";
    stock.profile_feature_id = "stock-sketch";
    stock.regions = {rectangular_region("stock-region", -10, -10, 10, 10)};
    stock.pad_length = 20;
    for (const std::string kind : {"COUNTERBORE", "COUNTERSINK"}) {
        ProfilePadSpec hole;
        hole.feature_id = "hole";
        hole.body_id = "body";
        hole.input_feature_id = "stock";
        hole.profile_feature_id = "first-sketch";
        hole.generator = "HOLE";
        hole.body_operation = "REMOVE";
        hole.extent = "BLIND";
        hole.pad_length = 8;
        hole.hole_kind = kind;
        hole.recess_diameter = 8;
        hole.recess_depth = 3;
        hole.countersink_angle = 3.14159265358979323846 / 2;
        ProfileCurveSpec circle;
        circle.entity_id = "point";
        circle.kind = "CIRCLE";
        circle.radius = 2;
        hole.regions = {{"hole/first-sketch/point", {"hole-loop/point", {circle}}, {}}};
        const auto before = kernel.evaluateProfilePadsWithHistory({stock, hole});
        hole.profile_feature_id = "other-sketch";
        hole.regions[0].id = "hole/other-sketch/point";
        const auto after = kernel.evaluateProfilePadsWithHistory({stock, hole});
        const auto mouth = [&](const auto& result) {
            for (const auto& output : result.feature_results.back().semantic_outputs)
                if (output.semantic_ref.output_slot == "HOLE_" + kind + "_MOUTH")
                    return output.semantic_ref;
            throw std::runtime_error("missing mouth");
        };
        EXPECT_NE(mouth(before).source_ids, mouth(after).source_ids)
            << "Hole point identity includes its sketch, even when entity IDs are equal";
    }
}
}  // namespace occccad::kernel

namespace occccad::kernel {
TEST(GeometryExchange, BlindEngineeringHoleToolsReplicateFromWarmCheckpoints) {
    const std::array<double, 12> identity = {1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0},
                                 rx = {-1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0},
                                 ry = {1, 0, 0, 0, 0, -1, 0, 0, 0, 0, 1, 0};
    for (const std::string kind : {"SIMPLE", "COUNTERBORE", "COUNTERSINK"})
        for (const std::string mode : {"LINEAR", "CIRCULAR", "MIRROR"}) {
            SCOPED_TRACE(kind + "/" + mode);
            OcctKernel kernel;
            ProfilePadSpec stock;
            stock.feature_id = "base";
            stock.body_id = "body";
            stock.profile_feature_id = "stock-sketch";
            stock.regions = {rectangular_region("stock-region", -50, -50, 50, 50)};
            stock.pad_length = 12;
            ProfilePadSpec hole;
            hole.feature_id = "hole";
            hole.body_id = "body";
            hole.profile_feature_id = "point-sketch";
            hole.generator = "HOLE";
            hole.body_operation = "REMOVE";
            hole.extent = "BLIND";
            hole.pad_length = 5;
            hole.hole_kind = kind;
            hole.recess_diameter = 4;
            hole.recess_depth = 1.5;
            hole.countersink_angle = 3.14159265358979323846 / 2;
            hole.plane_origin = {8, 8, 0};
            hole.plane_normal={0,0,1};hole.plane_u_direction={1,0,0};
            ProfileCurveSpec circle;
            circle.entity_id = "point";
            circle.kind = "CIRCLE";
            circle.radius = 1;
            hole.regions = {{"hole/point-sketch/point", {"loop", {circle}}, {}}};
            ProfilePadSpec pattern;
            pattern.feature_id = "array";
            pattern.body_id = "body";
            pattern.generator = "SOLID_PATTERN";
            pattern.body_operation = "REMOVE";
            pattern.pattern_source_kind = "GENERATOR_TOOL";
            pattern.pattern_source_feature_id = "hole";
            pattern.pattern_placements = {{0, identity}};
            if (mode == "LINEAR") {
                auto a = identity, b = identity;
                a[3] = 12;
                b[3] = 36;
                pattern.pattern_placements.push_back({1, a});
                pattern.pattern_placements.push_back({3, b});
            } else if (mode == "CIRCULAR") {
                pattern.pattern_placements.push_back({1, {0, -1, 0, 0, 1, 0, 0, 0, 0, 0, 1, 0}});
                pattern.pattern_placements.push_back({2, {-1, 0, 0, 0, 0, -1, 0, 0, 0, 0, 1, 0}});
            } else
                pattern.pattern_placements.push_back({1, rx});
            PartRuntimeStats stats;
            PartRuntimeOptions runtime;
            runtime.stats = &stats;
            runtime.stage_keys = {kind + mode + "/base", kind + mode + "/hole"};
            kernel.evaluateProfilePadsWithHistory(
                {stock, hole}, {}, nullptr, runtime);  // No consumer yet: cache the complete tool.
            runtime.stage_keys.push_back(kind + mode + "/array");
            const auto hot =
                kernel.evaluateProfilePadsWithHistory({stock, hole, pattern}, {}, nullptr, runtime);
            EXPECT_EQ(stats.stages_reused, 2);
            EXPECT_EQ(stats.stages_executed, 1);
            EXPECT_EQ(stats.generator_calls, 0);
            const double unit = 3.14159265358979323846 * (5 + (kind == "COUNTERBORE"   ? 4.5
                                                               : kind == "COUNTERSINK" ? 4. / 3.
                                                                                       : 0.));
            EXPECT_NEAR(kernel.getVolume(hot.geometry_id),
                        120000 - pattern.pattern_placements.size() * unit, 1e-5);
            EXPECT_TRUE(hot.feature_results.back().topology_history_complete);
            const auto hasSlot = [&](int slot) {
                return std::any_of(hot.feature_results.back().semantic_outputs.begin(),
                                   hot.feature_results.back().semantic_outputs.end(),
                                   [&](const auto& out) {
                                       return out.semantic_ref.feature_id == "array" &&
                                              out.semantic_ref.output_slot.find(
                                                  "MEMBER/" + std::to_string(slot) + "/") == 0;
                                   });
            };
            EXPECT_TRUE(hasSlot(1));
            if (mode == "LINEAR") {
                EXPECT_TRUE(hasSlot(3));
                EXPECT_FALSE(hasSlot(2));
            }
            OcctKernel cold;
            const auto rebuilt = cold.evaluateProfilePadsWithHistory({stock, hole, pattern});
            EXPECT_EQ(hot.geometry_id, rebuilt.geometry_id);
            EXPECT_EQ(hot.feature_results.back().topology_history.evidence_digest,
                      rebuilt.feature_results.back().topology_history.evidence_digest);
            if (mode == "MIRROR") {
                auto next = pattern;
                next.feature_id = "chain";
                next.pattern_source_feature_id = "array";
                next.pattern_placements = {{0, identity}, {1, ry}};
                const auto chained =
                    kernel.evaluateProfilePadsWithHistory({stock, hole, pattern, next});
                EXPECT_NEAR(kernel.getVolume(chained.geometry_id), 120000 - 3 * unit, 1e-5);
                auto multi = pattern;
                multi.feature_id = "multi";
                multi.additional_pattern_sources = {{"array", "GENERATOR_TOOL", ""}};
                auto shift = identity;
                shift[7] = 15;
                multi.pattern_placements = {{0, identity}, {1, shift}};
                const auto multiple =
                    kernel.evaluateProfilePadsWithHistory({stock, hole, pattern, multi});
                EXPECT_NEAR(kernel.getVolume(multiple.geometry_id), 120000 - 4 * unit, 1e-5);
                multi.additional_pattern_sources = {{"hole", "GENERATOR_TOOL", ""}};
                EXPECT_THROW(kernel.evaluateProfilePadsWithHistory({stock, hole, multi}),
                             std::invalid_argument);
            }
            auto through = hole;
            through.extent = "TO_PLANE";
            through.termination_origin={0,0,5};through.termination_normal={0,0,1};
            EXPECT_THROW(kernel.evaluateProfilePadsWithHistory({stock, through, pattern}),
                         std::invalid_argument);
            auto wrong = pattern;
            wrong.body_operation = "ADD";
            EXPECT_THROW(kernel.evaluateProfilePadsWithHistory({stock, hole, wrong}),
                         std::invalid_argument);
            wrong = pattern;
            wrong.body_id = "other-body";
            EXPECT_THROW(kernel.evaluateProfilePadsWithHistory({stock, hole, wrong}),
                         std::invalid_argument);
        }
}
}  // namespace occccad::kernel

namespace occccad::kernel { namespace {
TEST(GeometryExchange, DraftAdditiveRangesCopyNetMaterialAndOwnAngleFaces) {
    for (const bool reversed : {false,true}) for (const int generator : {0,1,2}) {
        SCOPED_TRACE(reversed);
        SCOPED_TRACE(generator);
        OcctKernel kernel;
        ProfilePadSpec base; base.feature_id="base";base.body_id="body";base.profile_feature_id="base-sketch";
        base.regions={rectangular_region("stock",-23,-16,20,18)};base.pad_length=4;
        ProfilePadSpec boss=base;boss.feature_id="boss";boss.input_feature_id="base";boss.profile_feature_id="boss-sketch";
        boss.regions={rectangular_region("blade",7,-2,11,2)};boss.plane_origin={0,0,4};boss.plane_normal={0,0,1};boss.plane_u_direction={1,0,0};boss.pad_length=10;boss.body_operation="ADD";
        if(generator==1) {
            auto a=loft_rectangle("start",4),b=loft_rectangle("end",14);
            a.region=rectangular_region("blade-a",7,-2,11,2);b.region=rectangular_region("blade-b",7,-2,11,2);
            boss=loft_spec({a,b});boss.feature_id="boss";boss.input_feature_id="base";boss.body_operation="ADD";
        }
        if(generator==2) {
            boss.generator="REVOLVE";boss.plane_origin={0,0,0};boss.plane_normal={0,-1,0};boss.plane_u_direction={1,0,0};
            boss.regions={rectangular_region("sector",7,4,11,14)};boss.axis_start={0,0};boss.axis_end={0,1};boss.revolve_angle=25*3.141592653589793/180;
        }
        const auto seed=kernel.evaluateProfilePadsWithHistory({base,boss});
        ProfilePadSpec draft;draft.feature_id="draft";draft.body_id="body";draft.input_feature_id="boss";draft.generator="DRAFT";
        draft.neutral_origin={0,0,4};draft.neutral_normal={0,0,1};draft.revolve_angle=3*3.141592653589793/180;draft.reversed=reversed;
        for(const auto& o:seed.feature_results.back().semantic_outputs)
            if(o.topology_type==PersistentTopologyType::face && o.semantic_ref.feature_id=="boss" && o.evidence.geometry_type=="PLANE" && std::abs(o.evidence.direction.z)<.1)
                draft.selections.push_back({o.semantic_ref.feature_id,o.semantic_ref.output_slot,o.semantic_ref.source_ids});
        ASSERT_EQ(draft.selections.size(),generator==2?2U:4U);
        PartRuntimeStats stats;PartRuntimeOptions runtime;runtime.stats=&stats;runtime.stage_keys={"stock","boss","draft"};
        const auto tapered=kernel.evaluateProfilePadsWithHistory({base,boss,draft},{},nullptr,runtime);
        unsigned owned=0;
        for(const auto& o:tapered.feature_results.back().semantic_outputs)
            if(o.topology_type==PersistentTopologyType::face && o.semantic_ref.feature_id=="draft" && o.semantic_ref.output_slot.find("DRAFTED_FROM/")==0)++owned;
        EXPECT_EQ(owned,generator==2?2U:4U);
        const auto stock=43*34*4.;const auto delta=kernel.getVolume(tapered.geometry_id)-stock;
        EXPECT_GT(delta,0);EXPECT_NE(delta,160);
        ProfilePadSpec pattern;pattern.feature_id="copies";pattern.body_id="body";pattern.input_feature_id="draft";pattern.generator="SOLID_PATTERN";
        pattern.body_operation="ADD";pattern.pattern_source_kind="FEATURE_DELTA";pattern.pattern_start_feature_id="boss";pattern.pattern_source_feature_id="draft";
        for(int kind=0;kind<3;++kind) {
            pattern.pattern_placements={{0,{1,0,0,0,0,1,0,0,0,0,1,0}},{1,kind==0?std::array<double,12>{1,0,0,-18,0,1,0,0,0,0,1,0}:kind==1?std::array<double,12>{-1,0,0,0,0,-1,0,0,0,0,1,0}:std::array<double,12>{-1,0,0,0,0,1,0,0,0,0,1,0}}};
            runtime.stage_keys={"stock","boss","draft","copies-"+std::to_string(kind)};
            const auto result=kernel.evaluateProfilePadsWithHistory({base,boss,draft,pattern},{},nullptr,runtime);
            EXPECT_GE(stats.stages_reused,3U);
            EXPECT_NEAR(kernel.getVolume(result.geometry_id),stock+2*delta,1e-5);
            EXPECT_TRUE(result.feature_results.back().topology_history_complete);
            bool member=false;for(const auto& o:result.feature_results.back().semantic_outputs)member|=o.semantic_ref.output_slot.find("MEMBER/1/")==0;
            EXPECT_TRUE(member);
            runtime.force_cold=true;
            const auto cold=kernel.evaluateProfilePadsWithHistory({base,boss,draft,pattern},{},nullptr,runtime);
            EXPECT_EQ(result.geometry_id,cold.geometry_id);EXPECT_EQ(result.feature_results.back().topology_history.evidence_digest,cold.feature_results.back().topology_history.evidence_digest);
            runtime.force_cold=false;
        }
        if(generator==0) {
            std::vector<ProfilePadSpec> chain{base,boss,draft};
            auto stage=tapered;
            for(const std::string modifier : {"CHAMFER","FILLET"}) {
                ProfilePadSpec local;local.feature_id=modifier;local.body_id="body";local.input_feature_id=chain.back().feature_id;
                local.generator=modifier;local.pad_length=modifier=="CHAMFER"?.15:.08;
                for(const auto& o:stage.feature_results.back().semantic_outputs)
                    if(o.topology_type==PersistentTopologyType::edge && o.evidence.geometry_type=="LINE" && queried_centroid(kernel,stage.geometry_id,o).z>4.1) {
                        local.selections={{o.semantic_ref.feature_id,o.semantic_ref.output_slot,o.semantic_ref.source_ids}};break;
                    }
                ASSERT_EQ(local.selections.size(),1U)<<modifier;chain.push_back(local);stage=kernel.evaluateProfilePadsWithHistory(chain);
            }
            auto combined=pattern;combined.pattern_source_feature_id=chain.back().feature_id;combined.input_feature_id=chain.back().feature_id;
            const auto net=kernel.getVolume(stage.geometry_id)-stock;chain.push_back(combined);
            const auto copied=kernel.evaluateProfilePadsWithHistory(chain);
            EXPECT_NEAR(kernel.getVolume(copied.geometry_id),stock+2*net,1e-5);EXPECT_TRUE(copied.feature_results.back().topology_history_complete);
        }
        // Selecting the base walls makes this a real subtractive range. Never
        // substitute a whole Body or skip the exact containment gate.
        draft.selections.clear();draft.reversed=false;draft.neutral_origin={0,0,0};
        for(const auto& o:seed.feature_results.front().semantic_outputs)
            if(o.topology_type==PersistentTopologyType::face && std::abs(o.evidence.direction.z)<.1)
                draft.selections.push_back({o.semantic_ref.feature_id,o.semantic_ref.output_slot,o.semantic_ref.source_ids});
        try {kernel.evaluateProfilePadsWithHistory({base,boss,draft,pattern});FAIL()<<"removed baseline accepted";}
        catch(const std::exception& e){EXPECT_NE(std::string(e.what()).find("PATTERN_RANGE_REMOVES_BASELINE"),std::string::npos)<<e.what();}
    }
}
} }

namespace occccad::kernel {
TEST(GeometryExchange, HoleToPlaneExactBottomRecessAndHistory) {
    constexpr double pi = 3.14159265358979323846;
    OcctKernel kernel;
    ProfilePadSpec stock; stock.feature_id="stock";stock.body_id="body";stock.profile_feature_id="stock-sketch";
    stock.regions={rectangular_region("stock-region",-10,-10,10,10)};stock.pad_length=30;
    ProfileCurveSpec circle;circle.entity_id="point";circle.kind="CIRCLE";circle.radius=2;
    ProfilePadSpec hole;hole.feature_id="hole";hole.body_id="body";hole.input_feature_id="stock";hole.profile_feature_id="point-sketch";
    hole.generator="HOLE";hole.body_operation="REMOVE";hole.extent="TO_PLANE";
    hole.plane_origin={0,0,15};hole.plane_normal={0,0,1};hole.plane_u_direction={1,0,0};
    hole.regions={{"hole/point-sketch/point",{"hole-loop/point",{circle}},{}}};
    hole.recess_diameter=8;hole.recess_depth=2;hole.countersink_angle=pi/2;
    for(const std::string kind:{"SIMPLE","COUNTERBORE","COUNTERSINK"})
      for(bool reverse:{false,true})for(double slope:{0.,.5}) {
        hole.hole_kind=kind;hole.reversed=reverse;
        hole.termination_origin={0,0,reverse?7.:23.};hole.termination_normal={-slope,0,1};
        const auto result=kernel.evaluateProfilePadsWithHistory({stock,hole});
        const double extra=kind=="SIMPLE"?0:kind=="COUNTERBORE"?24.:32./3.;
        EXPECT_NEAR(kernel.getVolume(result.geometry_id),12000-pi*(32+extra),1e-5);
        const auto& tip=result.feature_results.back();EXPECT_TRUE(tip.topology_history_complete);
        bool cap=false;
        for(const auto& out:tip.semantic_outputs)if(out.semantic_ref.feature_id=="hole"&&out.semantic_ref.output_slot.rfind("END_CAP/",0)==0) {
          cap=true;
          EXPECT_EQ(out.evidence.geometry_type,"PLANE");
          const auto& e=out.evidence;
          EXPECT_NEAR(e.origin.z-hole.termination_origin.z-slope*e.origin.x,0,1e-7);
          EXPECT_NEAR(std::abs(e.direction.z-slope*e.direction.x),std::sqrt(1+slope*slope),1e-7);
        }
        EXPECT_TRUE(cap);
        OcctKernel cold;const auto rebuilt=cold.evaluateProfilePadsWithHistory({stock,hole});
        EXPECT_EQ(result.geometry_id,rebuilt.geometry_id);
        EXPECT_EQ(tip.topology_history.evidence_digest,rebuilt.feature_results.back().topology_history.evidence_digest);
      }
    hole.reversed=false;hole.hole_kind="SIMPLE";
    for(const auto& target:std::vector<std::pair<Vec3,Vec3>>{{{0,0,23},{1,0,0}},{{0,0,7},{0,0,1}},{{0,0,15},{0,0,1}},{{0,0,16},{-1,0,1}}}) {
      hole.termination_origin=target.first;hole.termination_normal=target.second;
      EXPECT_THROW(kernel.evaluateProfilePadsWithHistory({stock,hole}),std::invalid_argument);
    }
    // Axis end is beyond both recess depths, and the small main circle starts
    // wholly before the plane. The wide recess still crosses/touches the plane.
    for(const std::string kind:{"COUNTERBORE","COUNTERSINK"}) {
      hole.hole_kind=kind;hole.termination_origin={0,0,18};hole.termination_normal={-.75,0,1};
      try { kernel.evaluateProfilePadsWithHistory({stock,hole});FAIL()<<"recess escaped plane"; }
      catch(const std::invalid_argument& e) { EXPECT_NE(std::string(e.what()).find("TO_PLANE_HOLE_RECESS_INTERSECTION"),std::string::npos); }
    }
}
}

namespace occccad::kernel {
TEST(GeometryExchange, DirectionalThroughHoleToolsRebuildAgainstFrozenPatternTarget) {
    constexpr double pi=3.14159265358979323846;
    const std::array<double,12> identity{1,0,0,0,0,1,0,0,0,0,1,0};
    ProfilePadSpec stock;stock.feature_id="stock";stock.body_id="body";stock.profile_feature_id="stock-sketch";
    stock.regions={rectangular_region("stock-region",-50,-30,50,30)};stock.pad_length=14;
    ProfilePadSpec boss=stock;boss.feature_id="later-boss";boss.input_feature_id="hole";boss.profile_feature_id="boss-sketch";
    boss.regions={rectangular_region("boss-region",-49,-29,49,29)};
    boss.plane_origin={0,0,14};boss.plane_normal={0,0,1};boss.plane_u_direction={1,0,0};boss.pad_length=16;
    const double full=84000+98*58*16;
    ProfileCurveSpec circle;circle.entity_id="point";circle.kind="CIRCLE";circle.radius=1;
    ProfilePadSpec hole;hole.feature_id="hole";hole.body_id="body";hole.input_feature_id="stock";hole.profile_feature_id="point-sketch";
    hole.generator="HOLE";hole.body_operation="REMOVE";hole.extent="THROUGH_ALL";
    hole.plane_origin={6,8,10};hole.plane_normal={0,0,1};hole.plane_u_direction={1,0,0};
    hole.regions={{"hole/point-sketch/point",{"point-loop",{circle}},{}}};
    hole.recess_diameter=4;hole.recess_depth=1.5;hole.countersink_angle=pi/2;
    ProfilePadSpec pattern;pattern.feature_id="array";pattern.body_id="body";pattern.generator="SOLID_PATTERN";
    pattern.body_operation="REMOVE";pattern.pattern_source_kind="GENERATOR_TOOL";pattern.pattern_source_feature_id="hole";
    const auto same=[&](OcctKernel& kernel,const ProfileEvaluationResult& hot,const std::vector<ProfilePadSpec>& specs) {
        EXPECT_TRUE(hot.feature_results.back().topology_history_complete);
        OcctKernel cold;const auto rebuilt=cold.evaluateProfilePadsWithHistory(specs);
        EXPECT_EQ(kernel.serializeBrepr(hot.geometry_id),cold.serializeBrepr(rebuilt.geometry_id));
        EXPECT_EQ(hot.feature_results.back().topology_history.evidence_digest,rebuilt.feature_results.back().topology_history.evidence_digest);
    };
    for(const std::string kind:{"SIMPLE","COUNTERBORE","COUNTERSINK"})for(const std::string mode:{"LINEAR","CIRCULAR","MIRROR"}) {
        SCOPED_TRACE(kind+mode);OcctKernel kernel;hole.hole_kind=kind;
        const double extra=kind=="COUNTERBORE"?4.5:kind=="COUNTERSINK"?4./3.:0.;
        pattern.pattern_placements={{0,identity}};
        double removed=4+extra;
        if(mode=="LINEAR") {
            auto first=identity,third=identity;first[3]=12;first[11]=6;third[3]=36;third[11]=-12;
            pattern.pattern_placements.push_back({1,first});pattern.pattern_placements.push_back({3,third});
            removed+=14+extra+30; // Entry recess at z=-2 stays outside material.
        } else if(mode=="CIRCULAR") {
            // Rotate about Y through z=10: +X from (0,8,4), then -Z from (-6,8,10).
            pattern.pattern_placements.push_back({1,{0,0,1,-10,0,1,0,0,-1,0,0,10}});
            pattern.pattern_placements.push_back({2,{-1,0,0,0,0,1,0,0,0,0,-1,20}});
            removed+=50+10+2*extra;
        } else {
            // Reflect across z=10: cut only below the plane, leaving the later boss above it.
            pattern.pattern_placements.push_back({1,{1,0,0,0,0,1,0,0,0,0,-1,20}});
            removed+=10+extra;
        }
        PartRuntimeStats stats;PartRuntimeOptions runtime;runtime.stats=&stats;
        runtime.stage_keys={kind+mode+"/stock",kind+mode+"/hole",kind+mode+"/boss"};
        kernel.evaluateProfilePadsWithHistory({stock,hole,boss},{},nullptr,runtime);
        if(mode=="LINEAR") {
            auto preview=pattern;preview.feature_id="cancelled-mirror";
            preview.pattern_placements={{0,identity},{1,{1,0,0,0,0,1,0,0,0,0,-1,20}}};
            auto temporary=runtime;temporary.stage_keys.push_back(kind+mode+"/cancelled-mirror");
            kernel.evaluateProfilePadsWithHistory({stock,hole,boss,preview},{},nullptr,temporary);
        }
        runtime.stage_keys.push_back(kind+mode+"/array");
        const auto hot=kernel.evaluateProfilePadsWithHistory({stock,hole,boss,pattern},{},nullptr,runtime);
        EXPECT_EQ(stats.stages_reused,3);EXPECT_EQ(stats.stages_executed,1);
        EXPECT_EQ(stats.generator_calls,pattern.pattern_placements.size()-1);
        EXPECT_NEAR(kernel.getVolume(hot.geometry_id),full-pi*removed,1e-5);
        same(kernel,hot,{stock,hole,boss,pattern});
        if(mode=="MIRROR") {
            auto next=pattern;next.feature_id="chain";next.pattern_source_feature_id="array";
            auto shift=identity;shift[3]=-20;shift[11]=5;next.pattern_placements={{0,identity},{1,shift}};
            const auto chained=kernel.evaluateProfilePadsWithHistory({stock,hole,boss,pattern,next});
            EXPECT_NEAR(kernel.getVolume(chained.geometry_id),full-pi*(removed+15+extra),1e-5);
            same(kernel,chained,{stock,hole,boss,pattern,next});
            // Probe the protected side of the shifted reverse member. Its recess
            // never migrates to the Body surface at z=30.
            auto probe=hole;probe.feature_id="protected-material";probe.extent="BLIND";probe.pad_length=2;probe.hole_kind="SIMPLE";
            probe.plane_origin={-14,8,20};probe.input_feature_id="chain";
            const auto protected_side=kernel.evaluateProfilePadsWithHistory({stock,hole,boss,pattern,next,probe});
            EXPECT_NEAR(kernel.getVolume(protected_side.geometry_id),kernel.getVolume(chained.geometry_id)-2*pi,1e-5);
        }
    }
    // Mixed finite + deferred seed tools retain their own semantics through a
    // second copy. Slot 0 of either pattern is never replayed.
    for(const std::string kind:{"SIMPLE","COUNTERBORE","COUNTERSINK"}) {
        SCOPED_TRACE(kind);OcctKernel kernel;hole.hole_kind=kind;
        const double extra=kind=="COUNTERBORE"?4.5:kind=="COUNTERSINK"?4./3.:0.;
        auto blind=hole;blind.feature_id="blind";blind.extent="BLIND";blind.pad_length=3;blind.hole_kind="SIMPLE";
        blind.plane_origin={-25,-20,10};blind.input_feature_id="hole";
        auto multi=pattern;multi.feature_id="multi";multi.additional_pattern_sources={{"blind","GENERATOR_TOOL",""}};
        auto shift=identity;shift[7]=15;multi.pattern_placements={{0,identity},{1,shift}};
        auto outer=pattern;outer.feature_id="outer";outer.pattern_source_feature_id="multi";
        outer.pattern_placements={{0,identity},{1,{1,0,0,0,0,-1,0,0,0,0,1,0}}};
        const auto result=kernel.evaluateProfilePadsWithHistory({stock,hole,blind,boss,multi,outer});
        EXPECT_NEAR(kernel.getVolume(result.geometry_id),full-pi*(53+3*extra),1e-5);
        same(kernel,result,{stock,hole,blind,boss,multi,outer});
    }
    // Mirror the real command path: an unchanged stock checkpoint, edited
    // diameter/point, and non-axis-aligned placement from the shared parameters.
    for(const std::string kind:{"SIMPLE","COUNTERBORE","COUNTERSINK"}) {
        SCOPED_TRACE(kind+" parameter checkpoint");OcctKernel kernel;
        auto edited=hole;edited.hole_kind=kind;edited.regions[0].outer.curves[0].radius=1.2;edited.plane_origin={7,8,10};
        auto blind=hole;blind.feature_id="blind";blind.extent="BLIND";blind.pad_length=3;blind.hole_kind="SIMPLE";blind.plane_origin={-25,-20,10};
        auto array=pattern;array.feature_id="edited-array";array.pattern_placements={{0,identity}};
        for(int slot:{1,3}) {auto m=identity;const double norm=std::hypot(std::hypot(12.,0.),6.);m[3]=slot*std::sqrt(180.)*(12/norm);m[11]=slot*std::sqrt(180.)*(6/norm);array.pattern_placements.push_back({static_cast<uint32_t>(slot),m});}
        PartRuntimeOptions options;options.stage_keys={kind+"/stock",kind+"/initial-hole",kind+"/initial-blind",kind+"/initial-boss"};
        const auto initial=kernel.evaluateProfilePadsWithHistory({stock,hole,blind,boss},{},nullptr,options);
        kernel.tessellate(initial.geometry_id,.1,.2,false);
        options.stage_keys={kind+"/stock",kind+"/edited-hole",kind+"/edited-blind",kind+"/edited-boss",kind+"/edited-array"};
        const auto hot=kernel.evaluateProfilePadsWithHistory({stock,edited,blind,boss,array},{},nullptr,options);
        same(kernel,hot,{stock,edited,blind,boss,array});
        options.force_cold=true;
        const auto cold=kernel.evaluateProfilePadsWithHistory({stock,edited,blind,boss,array},{},nullptr,options);
        EXPECT_EQ(hot.geometry_id,cold.geometry_id);
    }

}
}

namespace occccad::kernel {
TEST(GeometryExchange, FiniteRemovalRangesPreserveInnerFilletsAndWarmNaming) {
    constexpr double pi=3.14159265358979323846;
    const std::array<double,12> identity{1,0,0,0,0,1,0,0,0,0,1,0};
    for(const std::string family:{"FINITE","SYMMETRIC","TWO_SIDED","REVOLVE","LOFT","SIMPLE","COUNTERBORE","COUNTERSINK"}) {
        SCOPED_TRACE(family);OcctKernel kernel;
        ProfilePadSpec base;base.feature_id="base";base.body_id="body";base.profile_feature_id="base-sketch";
        base.regions={rectangular_region("stock",-40,-25,40,25)};base.pad_length=12;
        ProfileCurveSpec circle;circle.entity_id="point";circle.kind="CIRCLE";circle.radius=2;
        ProfilePadSpec cut;cut.feature_id="cut";cut.body_id="body";cut.input_feature_id="base";cut.profile_feature_id="cut-sketch";
        cut.body_operation="REMOVE";cut.pad_length=6;cut.extent="FINITE";cut.reversed=true;
        cut.plane_origin={12,6,12};cut.plane_normal={0,0,1};cut.plane_u_direction={1,0,0};cut.regions={{"cut-region",{"cut-loop",{circle}},{}}};
        if(family=="SYMMETRIC") {cut.extent=family;cut.pad_length=12;}
        else if(family=="TWO_SIDED") {cut.extent=family;cut.second_length=3;}
        else if(family=="REVOLVE") {
            cut.generator="REVOLVE";cut.reversed=false;cut.revolve_angle=2*pi;cut.plane_origin={0,6,0};cut.plane_normal={0,-1,0};
            cut.regions={rectangular_region("sector",12,6,14,12)};cut.axis_start={12,0};cut.axis_end={12,12};
        } else if(family=="LOFT") {
            cut.generator="LOFT";cut.reversed=false;auto a=loft_rectangle("top",12),b=loft_rectangle("bottom",6);
            a.origin={12,6,12};b.origin={12,6,6};a.region=cut.regions[0];b.region=cut.regions[0];b.region.id="bottom-region";cut.sections={a,b};
        } else if(family=="SIMPLE"||family=="COUNTERBORE"||family=="COUNTERSINK") {
            cut.generator="HOLE";cut.extent="BLIND";cut.hole_kind=family;cut.recess_diameter=6;cut.recess_depth=2;cut.countersink_angle=pi/2;
        }
        const auto cavity=kernel.evaluateProfilePadsWithHistory({base,cut});
        ProfilePadSpec round;round.feature_id="round";round.body_id="body";round.input_feature_id="cut";round.generator="FILLET";round.pad_length=.5;
        for(const auto& out:cavity.feature_results.back().semantic_outputs)
            if(out.topology_type==PersistentTopologyType::edge && out.evidence.geometry_type=="CIRCLE" && std::abs(out.evidence.origin.z-6)<1e-7)
                round.selections.push_back({out.semantic_ref.feature_id,out.semantic_ref.output_slot,out.semantic_ref.source_ids});
        ASSERT_FALSE(round.selections.empty());
        PartRuntimeStats stats;PartRuntimeOptions runtime;runtime.stats=&stats;runtime.stage_keys={family+"/base",family+"/cut",family+"/round"};
        const auto seed=kernel.evaluateProfilePadsWithHistory({base,cut,round},{},nullptr,runtime);
        const double net=48000-kernel.getVolume(seed.geometry_id);
        EXPECT_GT(net,0);EXPECT_GT(kernel.getVolume(seed.geometry_id),kernel.getVolume(cavity.geometry_id));
        ProfilePadSpec copy;copy.feature_id="copy";copy.body_id="body";copy.input_feature_id="round";copy.generator="SOLID_PATTERN";copy.body_operation="REMOVE";
        copy.pattern_source_kind="FEATURE_DELTA";copy.pattern_start_feature_id="cut";copy.pattern_source_feature_id="round";
        for(const std::string mode:{"LINEAR","CIRCULAR","MIRROR"}) {
            SCOPED_TRACE(mode);auto matrix=identity;
            if(mode=="LINEAR")matrix[3]=-24;
            else if(mode=="CIRCULAR"){matrix[0]=-1;matrix[5]=-1;}
            else matrix[0]=-1;
            copy.pattern_placements={{0,identity},{1,matrix}};runtime.stage_keys.resize(3);runtime.stage_keys.push_back(family+mode+"/copy");
            const auto hot=kernel.evaluateProfilePadsWithHistory({base,cut,round,copy},{},nullptr,runtime);
            EXPECT_EQ(stats.stages_reused,3);EXPECT_EQ(stats.stages_executed,1);
            EXPECT_NEAR(kernel.getVolume(hot.geometry_id),48000-2*net,1e-5);
            EXPECT_TRUE(hot.feature_results.back().topology_history_complete);
            OcctKernel cold;const auto rebuilt=cold.evaluateProfilePadsWithHistory({base,cut,round,copy});
            EXPECT_EQ(hot.geometry_id,rebuilt.geometry_id);
            EXPECT_EQ(hot.feature_results.back().topology_history.evidence_digest,rebuilt.feature_results.back().topology_history.evidence_digest);
            auto next=copy;next.feature_id="second";next.pattern_source_kind="GENERATOR_TOOL";next.pattern_start_feature_id="";next.pattern_source_feature_id="copy";
            matrix=identity;matrix[7]=-12;next.pattern_placements={{0,identity},{1,matrix}};
            const auto chained=kernel.evaluateProfilePadsWithHistory({base,cut,round,copy,next});
            EXPECT_NEAR(kernel.getVolume(chained.geometry_id),48000-3*net,1e-5);
        }
    }
}

TEST(GeometryExchange, RemovalRangeRejectsAddedMaterialDespiteLowerTotalVolume) {
    constexpr double pi=3.14159265358979323846;OcctKernel kernel;
    ProfilePadSpec base;base.feature_id="base";base.body_id="body";base.profile_feature_id="stock-sketch";base.regions={rectangular_region("stock",-20,-20,20,20)};base.pad_length=10;
    ProfileCurveSpec circle;circle.entity_id="circle";circle.kind="CIRCLE";circle.center={-8,0};circle.radius=6;
    ProfilePadSpec cut;cut.feature_id="cut";cut.body_id="body";cut.profile_feature_id="pocket";cut.body_operation="REMOVE";cut.pad_length=8;cut.reversed=true;
    cut.plane_origin={0,0,10};cut.plane_normal={0,0,1};cut.plane_u_direction={1,0,0};cut.regions={{"pocket",{"loop",{circle}},{}}};
    const auto seed=kernel.evaluateProfilePadsWithHistory({base,cut});
    ProfilePadSpec draft;draft.feature_id="draft";draft.body_id="body";draft.generator="DRAFT";draft.neutral_normal={0,0,1};draft.revolve_angle=3*pi/180;
    for(const auto& out:seed.feature_results.back().semantic_outputs)
        if(out.topology_type==PersistentTopologyType::face && out.evidence.geometry_type=="PLANE"&&out.evidence.origin.x>19.9&&std::abs(out.evidence.direction.x)>.9)
            draft.selections.push_back({out.semantic_ref.feature_id,out.semantic_ref.output_slot,out.semantic_ref.source_ids});
    ASSERT_EQ(draft.selections.size(),1U);int rejected=0;
    for(bool reverse:{false,true}) {
        draft.reversed=reverse;const auto modified=kernel.evaluateProfilePadsWithHistory({base,cut,draft});
        EXPECT_LT(kernel.getVolume(modified.geometry_id),16000); // A volume-only gate would accept both.
        ProfilePadSpec copy;copy.feature_id="copies";copy.body_id="body";copy.generator="SOLID_PATTERN";copy.body_operation="REMOVE";copy.pattern_source_kind="FEATURE_DELTA";copy.pattern_start_feature_id="cut";copy.pattern_source_feature_id="draft";
        copy.pattern_placements={{0,{1,0,0,0,0,1,0,0,0,0,1,0}},{1,{1,0,0,0,0,1,0,12,0,0,1,0}}};
        try {kernel.evaluateProfilePadsWithHistory({base,cut,draft,copy});}
        catch(const std::invalid_argument& e) {if(std::string(e.what()).find("PATTERN_RANGE_ADDS_MATERIAL")!=std::string::npos)++rejected;else throw;}
    }
    EXPECT_EQ(rejected,1);
}

TEST(GeometryExchange, SweepSmoothMiterClosedAndAnnularHaveColdStableNaming) {
 const double pi=std::acos(-1.0);
 for(const std::string mode:{"STRAIGHT","SMOOTH","MITER","CLOSED","ANNULAR","FIXED","FIXED_CHAIN"}) {
  SCOPED_TRACE(mode);ProfilePadSpec spec;spec.feature_id="sweep";spec.body_id="body";spec.profile_feature_id="section";spec.generator="SWEEP";spec.body_operation="ADD";
  spec.plane_normal={1,0,0};spec.plane_u_direction={0,1,0};
  ProfileCurveSpec circle;circle.entity_id="outer";circle.kind="CIRCLE";circle.radius=1;
  ProfileRegionSpec region;region.id="region";region.outer.id="loop";region.outer.curves={circle};
  auto& path=spec.sweep_path;path.sketch_id="path";path.chain_id="chain";path.plane_normal={0,0,1};path.plane_u_direction={1,0,0};
  ProfileCurveSpec a;a.entity_id="a";a.kind="LINE";a.end={10,0};path.curves={a};double want=10*pi;
  if(mode=="FIXED"||mode=="FIXED_CHAIN"){
   path.frame_mode="FIXED";
   if(mode=="FIXED_CHAIN"){
    ProfileCurveSpec arc;arc.entity_id="b";arc.kind="ARC";arc.center={10,5};arc.radius=5;
    arc.start_angle=-pi/2;arc.end_angle=-pi/6;path.curves.push_back(arc);
    want+=pi*5*std::sin(pi/3);
   }
  }
  if(mode=="SMOOTH"){ProfileCurveSpec arc;arc.entity_id="b";arc.kind="ARC";arc.center={10,5};arc.radius=5;arc.start_angle=-pi/2;arc.end_angle=0;path.curves.push_back(arc);want=pi*(10+5*pi/2);}
  if(mode=="MITER"){auto line=a;line.entity_id="b";line.start={10,0};line.end={10,10};path.curves.push_back(line);want=20*pi;}
  if(mode=="CLOSED"){auto c=circle;c.entity_id="path-circle";c.radius=10;path.curves={c};path.closed=true;spec.plane_origin={10,0,0};spec.plane_normal={0,1,0};spec.plane_u_direction={1,0,0};want=20*pi*pi;}
  if(mode=="ANNULAR"){auto inner=circle;inner.entity_id="inner";inner.radius=.5;inner.reversed=true;region.holes.push_back({"inner-loop",{inner}});want*=.75;}
  spec.regions={region};OcctKernel kernel;const auto hot=kernel.evaluateProfilePadsWithHistory({spec});
  EXPECT_NEAR(kernel.getVolume(hot.geometry_id),want,1e-5);ASSERT_EQ(hot.feature_results.size(),1U);EXPECT_TRUE(hot.feature_results[0].topology_history_complete);
  OcctKernel cold;const auto rebuilt=cold.evaluateProfilePadsWithHistory({spec});EXPECT_EQ(hot.geometry_id,rebuilt.geometry_id);EXPECT_EQ(hot.feature_results[0].topology_history.evidence_digest,rebuilt.feature_results[0].topology_history.evidence_digest);
  auto wrong=spec;wrong.plane_normal={0,0,1};wrong.plane_u_direction={1,0,0};EXPECT_THROW(kernel.evaluateProfilePadsWithHistory({wrong}),std::invalid_argument);
  if(mode=="CLOSED"||mode=="MITER"||mode=="SMOOTH"||mode=="ANNULAR"){
   auto rejected=spec;
   rejected.sweep_path.frame_mode="FIXED";
   EXPECT_THROW(kernel.evaluateProfilePadsWithHistory({rejected}),std::invalid_argument);
  }
 }
}

TEST(GeometryExchange, EngineeringHoleGroupDrillDepthAndColdIdentity) {
 const double pi=std::acos(-1.0),tip=1/std::tan(pi/3);
 ProfilePadSpec stock;stock.feature_id="stock";stock.body_id="body";stock.profile_feature_id="base";stock.pad_length=20;stock.generator="LINEAR_EXTRUDE";stock.body_operation="ADD";
 ProfileRegionSpec base;base.id="base-region";base.outer.id="base-loop";
 const std::vector<Vec2> points{{-5,-5},{15,-5},{15,5},{-5,5}};
 for(int i=0;i<4;i++){ProfileCurveSpec c;c.kind="LINE";c.entity_id="edge-"+std::to_string(i);c.start=points[i];c.end=points[(i+1)%4];base.outer.curves.push_back(c);}stock.regions={base};
 ProfilePadSpec hole;hole.feature_id="hole";hole.body_id="body";hole.generator="HOLE";hole.body_operation="REMOVE";hole.extent="BLIND";hole.pad_length=5;hole.reversed=true;hole.drill_tip_angle=2*pi/3;hole.depth_convention="CYLINDER";
 for(const std::string id:{"a","b"}){HolePositionSpec p;p.profile_feature_id="positions";p.origin={id=="a"?0.:10.,0,20};p.normal={0,0,1};p.u_direction={1,0,0};p.region.id="hole/"+id;p.region.outer.id="loop/"+id;ProfileCurveSpec c;c.entity_id=id;c.kind="CIRCLE";c.radius=1;p.region.outer.curves={c};hole.hole_positions.push_back(p);}
 for(const std::string kind:{"SIMPLE","COUNTERBORE","COUNTERSINK"}) {
  SCOPED_TRACE(kind);hole.hole_kind=kind;hole.recess_diameter=4;hole.recess_depth=1;hole.countersink_angle=pi/2;
  double extra=kind=="SIMPLE"?0:kind=="COUNTERBORE"?3*pi:4*pi/3;
  OcctKernel k;const auto out=k.evaluateProfilePadsWithHistory({stock,hole});EXPECT_NEAR(k.getVolume(out.geometry_id),4000-2*(5*pi+pi*tip/3+extra),1e-5);EXPECT_TRUE(out.feature_results.back().topology_history_complete);
  auto total=hole;total.depth_convention="TIP";total.pad_length+=tip;OcctKernel cold;const auto other=cold.evaluateProfilePadsWithHistory({stock,total});EXPECT_NEAR(cold.getVolume(other.geometry_id),k.getVolume(out.geometry_id),1e-5);
  auto outside=hole;outside.hole_positions.back().origin.x=100;EXPECT_THROW(k.evaluateProfilePadsWithHistory({stock,outside}),std::invalid_argument);
  OcctKernel again;const auto rebuilt=again.evaluateProfilePadsWithHistory({stock,hole});EXPECT_EQ(out.geometry_id,rebuilt.geometry_id);EXPECT_EQ(out.feature_results.back().topology_history.evidence_digest,rebuilt.feature_results.back().topology_history.evidence_digest);
 }
}

TEST(GeometryExchange, LoftEndJetsMatchExactCylindricalSupportsAndColdNaming) {
 const double pi=std::acos(-1.0);
 for(const std::string condition:{"G1","G2"}) {
  SCOPED_TRACE(condition);OcctKernel kernel;ProfilePadSpec loft;loft.feature_id="blend";loft.body_id="blend-body";loft.generator="LOFT";loft.body_operation="ADD";
  for(int i=0;i<2;i++) {
   ProfilePadSpec cylinder;cylinder.feature_id=i?"end-cylinder":"start-cylinder";cylinder.body_id=cylinder.feature_id+"-body";cylinder.profile_feature_id=cylinder.feature_id+"-sketch";cylinder.generator="LINEAR_EXTRUDE";cylinder.pad_length=10;cylinder.plane_origin={0,0,i?30.:0.};cylinder.plane_normal={0,0,1};cylinder.plane_u_direction={1,0,0};
   ProfileCurveSpec c;c.entity_id="circle";c.kind="CIRCLE";c.radius=i?5:10;ProfileRegionSpec r;r.id="region";r.outer={"loop",{c}};cylinder.regions={r};
   const auto result=kernel.evaluateProfilePadsWithHistory({cylinder});BodyToolInput source;source.body_id=cylinder.body_id;source.feature_id=cylinder.feature_id;source.geometry_id=result.geometry_id;source.brep=kernel.serializeBrepr(result.geometry_id);
   FeatureTopologyRef support;
   for(const auto& output:result.feature_results.back().semantic_outputs) {const auto& ref=output.semantic_ref;source.topology.push_back({ref.feature_id,ref.output_slot,ref.source_ids,output.topology_type==PersistentTopologyType::face?TopologyType::FACE:output.topology_type==PersistentTopologyType::edge?TopologyType::EDGE:TopologyType::VERTEX,output.local_id});if(ref.output_slot.find("SIDE_FROM_PROFILE_EDGE/")==0)support={ref.feature_id,ref.output_slot,ref.source_ids};}
   ASSERT_FALSE(support.feature_id.empty());loft.tools.push_back(source);
   LoftSectionSpec section;section.sketch_id=i?"upper":"lower";section.region=r;section.origin={0,0,i?30.:10.};section.normal={0,0,1};section.u_direction={1,0,0};loft.sections.push_back(section);
   auto& boundary=i?loft.loft_end:loft.loft_start;boundary.condition=condition;boundary.supports={support};
  }
  const auto result=kernel.evaluateProfilePadsWithHistory({loft});const double blendIntegral=condition=="G2"?181./462:13./35;
  EXPECT_NEAR(kernel.getVolume(result.geometry_id),20*pi*(50+25*blendIntegral),1e-5);
  MeasurementElement measured;measured.geometry.geometry_id=result.geometry_id;measured.geometry.rotation={0,0,0,1};measured.kind="BODY";measured.mode="GEOMETRY";const auto item=kernel.measure_geometry("ITEM",{{measured}});ASSERT_TRUE(item.complete)<<item.diagnostic;EXPECT_NEAR(item.values.at("volumeMm3"),kernel.getVolume(result.geometry_id),1e-5);EXPECT_TRUE(result.feature_results.back().topology_history_complete);
  auto shape=loft_shape(kernel,result.geometry_id);bool tested=false;
  for(TopExp_Explorer faces(shape,TopAbs_FACE);faces.More();faces.Next()) {BRepAdaptor_Surface face(TopoDS::Face(faces.Current()));if(face.GetType()!=GeomAbs_BSplineSurface)continue;tested=true;
   for(double u:{.13,.43,.77})for(double v:{face.FirstVParameter(),face.LastVParameter()}) {gp_Pnt p;gp_Vec du,dv,duu,dvv,duv;face.D2(u,v,p,du,dv,duu,dvv,duv);EXPECT_NEAR(dv.X(),0,1e-7);EXPECT_NEAR(dv.Y(),0,1e-7);EXPECT_GT(dv.Z(),0);if(condition=="G2"){EXPECT_LT(dvv.Magnitude(),1e-7);EXPECT_LT(duv.Magnitude(),1e-7);}}
  }EXPECT_TRUE(tested);
  OcctKernel cold;const auto rebuilt=cold.evaluateProfilePadsWithHistory({loft});EXPECT_EQ(result.geometry_id,rebuilt.geometry_id);EXPECT_EQ(result.feature_results.back().topology_history.evidence_digest,rebuilt.feature_results.back().topology_history.evidence_digest);
  auto nearly=loft;nearly.loft_start.direction={1e-6,0,1};EXPECT_THROW(kernel.evaluateProfilePadsWithHistory({nearly}),std::invalid_argument);
  auto wrong=loft;wrong.loft_start.direction={1,0,1};EXPECT_THROW(kernel.evaluateProfilePadsWithHistory({wrong}),std::invalid_argument);
  auto missing=loft;missing.tools.pop_back();EXPECT_THROW(kernel.evaluateProfilePadsWithHistory({missing}),std::invalid_argument);
 }
}

TEST(GeometryExchange, PatternReexecutionResolvesEveryMemberAgainstFrozenSlopedTarget) {
 const double pi=std::acos(-1.0);OcctKernel kernel;
 ProfilePadSpec stock;stock.feature_id="stock";stock.body_id="body";stock.profile_feature_id="stock-profile";stock.generator="LINEAR_EXTRUDE";stock.plane="XZ";stock.pad_length=50;stock.body_operation="ADD";
 ProfileRegionSpec wedge;wedge.id="wedge";wedge.outer.id="wedge-loop";const std::vector<Vec2> p{{0,0},{30,0},{30,20},{0,10}};for(int i=0;i<4;i++){ProfileCurveSpec c;c.entity_id="wedge-"+std::to_string(i);c.kind="LINE";c.start=p[i];c.end=p[(i+1)%4];wedge.outer.curves.push_back(c);}stock.regions={wedge};
 ProfilePadSpec cut;cut.feature_id="cut";cut.body_id="body";cut.profile_feature_id="cut-profile";cut.generator="LINEAR_EXTRUDE";cut.body_operation="REMOVE";cut.extent="TO_NEXT";cut.plane="XY";ProfileCurveSpec c;c.kind="CIRCLE";c.entity_id="circle";c.center={5,-10};c.radius=1;cut.regions={{"cut-region",{"cut-loop",{c}}, {}}};
 const std::array<double,12> identity{1,0,0,0,0,1,0,0,0,0,1,0};ProfilePadSpec pattern;pattern.feature_id="pattern";pattern.body_id="body";pattern.generator="SOLID_PATTERN";pattern.body_operation="REMOVE";pattern.pattern_source_feature_id="cut";pattern.pattern_source_kind="FEATURE_REEXECUTION";
 for(const bool reflected:{false,true}){auto a=identity,b=identity;if(reflected){a[0]=-1;a[3]=30;pattern.pattern_placements={{0,identity},{1,a}};}else{a[3]=10;b[3]=20;pattern.pattern_placements={{0,identity},{1,a},{2,b}};}
 PartRuntimeStats stats;PartRuntimeOptions runtime;runtime.stats=&stats;runtime.stage_keys={"reexecution/stock","reexecution/cut"};kernel.evaluateProfilePadsWithHistory({stock,cut},{},nullptr,runtime);runtime.stage_keys.push_back(reflected?"reexecution/reflected":"reexecution/linear");const auto result=kernel.evaluateProfilePadsWithHistory({stock,cut,pattern},{},nullptr,runtime);
 EXPECT_NEAR(kernel.getVolume(result.geometry_id),22500-(reflected?30:45)*pi,1e-5);EXPECT_EQ(stats.generator_calls,reflected?1U:2U);EXPECT_EQ(stats.stages_reused,2U);EXPECT_TRUE(result.feature_results.back().topology_history_complete);
 std::set<std::string> members;for(const auto& out:result.feature_results.back().semantic_outputs){EXPECT_EQ(out.semantic_ref.feature_id.find("/reexecution/"),std::string::npos);if(out.semantic_ref.feature_id=="pattern")members.insert(out.semantic_ref.output_slot.substr(0,8));}EXPECT_TRUE(members.count("MEMBER/1"));if(!reflected)EXPECT_TRUE(members.count("MEMBER/2"));
 OcctKernel cold;const auto rebuilt=cold.evaluateProfilePadsWithHistory({stock,cut,pattern});EXPECT_EQ(result.geometry_id,rebuilt.geometry_id);EXPECT_EQ(result.feature_results.back().topology_history.evidence_digest,rebuilt.feature_results.back().topology_history.evidence_digest);
 if(!reflected){runtime.stage_keys.back()="reexecution/cancel-attempt";runtime.force_cold=true;runtime.cancelled=[&](){return stats.generator_calls>=3;};EXPECT_THROW(kernel.evaluateProfilePadsWithHistory({stock,cut,pattern},{},nullptr,runtime),std::runtime_error);runtime.cancelled={};runtime.force_cold=false;const auto after_cancel=kernel.evaluateProfilePadsWithHistory({stock,cut,pattern},{},nullptr,runtime);EXPECT_EQ(stats.stages_executed,1U);EXPECT_EQ(stats.stages_reused,2U);EXPECT_EQ(after_cancel.geometry_id,rebuilt.geometry_id);EXPECT_EQ(after_cancel.feature_results.back().topology_history.evidence_digest,rebuilt.feature_results.back().topology_history.evidence_digest);}

 }
}
TEST(GeometryExchange, PatternReexecutesCutAndChamferOnMirroredSlopedStock) {
 OcctKernel kernel;
 ProfilePadSpec stock;stock.feature_id="stock";stock.body_id="body";stock.profile_feature_id="stock-profile";stock.generator="LINEAR_EXTRUDE";stock.plane="XZ";stock.pad_length=50;stock.body_operation="ADD";
 ProfileRegionSpec wedge;wedge.id="wedge";wedge.outer.id="wedge-loop";const std::vector<Vec2> p{{0,0},{30,0},{30,20},{0,10}};for(int i=0;i<4;i++){ProfileCurveSpec c;c.entity_id="wedge-"+std::to_string(i);c.kind="LINE";c.start=p[i];c.end=p[(i+1)%4];wedge.outer.curves.push_back(c);}stock.regions={wedge};
 ProfilePadSpec cut;cut.feature_id="cut";cut.body_id="body";cut.profile_feature_id="cut-profile";cut.generator="LINEAR_EXTRUDE";cut.body_operation="REMOVE";cut.extent="TO_NEXT";cut.plane="XY";ProfileCurveSpec c;c.kind="CIRCLE";c.entity_id="circle";c.center={5,-10};c.radius=1;cut.regions={{"cut-region",{"cut-loop",{c}}, {}}};
 const auto cavity=kernel.evaluateProfilePadsWithHistory({stock,cut});
 ProfilePadSpec bevel;bevel.feature_id="bevel";bevel.body_id="body";bevel.input_feature_id="cut";bevel.generator="CHAMFER";bevel.pad_length=.25;
 for(const auto& out:cavity.feature_results.back().semantic_outputs) {
    if(out.topology_type==PersistentTopologyType::edge && out.evidence.geometry_type=="CIRCLE" && std::abs(out.evidence.origin.z)<1e-7) {
        bevel.selections.push_back({out.semantic_ref.feature_id,out.semantic_ref.output_slot,out.semantic_ref.source_ids});break;
    }
 }
 ASSERT_EQ(bevel.selections.size(),1U);
 const auto seed=kernel.evaluateProfilePadsWithHistory({stock,cut,bevel});
 auto bevelVolume=kernel.getVolume(cavity.geometry_id)-kernel.getVolume(seed.geometry_id);
 ASSERT_GT(bevelVolume,0);
 ProfilePadSpec pattern;pattern.feature_id="mirror";pattern.body_id="body";pattern.generator="SOLID_PATTERN";pattern.input_feature_id="bevel";pattern.body_operation="REMOVE";
 pattern.pattern_source_feature_id="bevel";pattern.pattern_start_feature_id="cut";pattern.pattern_source_kind="FEATURE_REEXECUTION";
 pattern.pattern_placements={{0,{1,0,0,0,0,1,0,0,0,0,1,0}},{1,{-1,0,0,30,0,1,0,0,0,0,1,0}}};
 const auto result=kernel.evaluateProfilePadsWithHistory({stock,cut,bevel,pattern});
 EXPECT_NEAR(kernel.getVolume(result.geometry_id),22500-30*std::acos(-1.0)-2*bevelVolume,1e-5);
 EXPECT_TRUE(result.feature_results.back().topology_history_complete);
 OcctKernel cold;const auto rebuilt=cold.evaluateProfilePadsWithHistory({stock,cut,bevel,pattern});
 EXPECT_EQ(result.feature_results.back().topology_history.evidence_digest,rebuilt.feature_results.back().topology_history.evidence_digest);
}

TEST(GeometryExchange, PatternReexecutionActuallyRebuildsAllSupportedGenerators) {
 const double pi=std::acos(-1.0);const std::array<double,12> identity{1,0,0,0,0,1,0,0,0,0,1,0};
 for(const std::string kind:{"LINEAR_EXTRUDE","REVOLVE","SWEEP","LOFT","HOLE"}) {
 SCOPED_TRACE(kind);OcctKernel kernel;ProfilePadSpec source;source.feature_id="source";source.body_id="body";source.profile_feature_id="profile";source.generator=kind;source.pad_length=2;source.body_operation="ADD";
 ProfileCurveSpec circle;circle.kind="CIRCLE";circle.entity_id="circle";circle.radius=1;ProfileRegionSpec region;region.id="region";region.outer={"loop",{circle}};source.regions={region};std::vector<ProfilePadSpec> specs;double want=6*pi;
 if(kind=="REVOLVE"){source.regions[0].outer.curves[0].center={5,0};source.revolve_angle=2*pi;source.axis_start={0,-10};source.axis_end={0,10};want=30*pi*pi;}
 if(kind=="SWEEP"){source.plane_normal={1,0,0};source.plane_u_direction={0,1,0};auto& path=source.sweep_path;path.sketch_id="path";path.chain_id="chain";path.plane_normal={0,0,1};path.plane_u_direction={1,0,0};ProfileCurveSpec c;c.entity_id="line";c.kind="LINE";c.end={10,0};path.curves={c};want=30*pi;}
 if(kind=="LOFT"){for(int i=0;i<2;i++){LoftSectionSpec section;section.sketch_id="section-"+std::to_string(i);section.region=region;section.region.outer.curves[0].radius=i?2:1;section.origin={0,0,i?10.:0.};section.normal={0,0,1};section.u_direction={1,0,0};source.sections.push_back(section);}want=70*pi;}
 if(kind=="HOLE"){ProfilePadSpec stock;stock.feature_id="stock";stock.body_id="body";stock.profile_feature_id="stock-profile";stock.generator="LINEAR_EXTRUDE";stock.pad_length=20;stock.regions={rectangular_region("stock-region",-5,-5,75,45)};specs.push_back(stock);source.body_operation="REMOVE";source.extent="BLIND";source.pad_length=5;source.reversed=true;source.plane_origin={0,0,20};source.plane_normal={0,0,1};source.plane_u_direction={1,0,0};want=80000-15*pi;}
 specs.push_back(source);ProfilePadSpec pattern;pattern.feature_id="pattern";pattern.body_id="body";pattern.generator="SOLID_PATTERN";pattern.body_operation=source.body_operation;pattern.pattern_source_feature_id="source";pattern.pattern_source_kind="FEATURE_REEXECUTION";auto a=identity,b=identity;a[7]=20;b[7]=40;pattern.pattern_placements={{0,identity},{1,a},{2,b}};specs.push_back(pattern);
 PartRuntimeStats stats;PartRuntimeOptions runtime;runtime.stats=&stats;const auto result=kernel.evaluateProfilePadsWithHistory(specs,{},nullptr,runtime);EXPECT_NEAR(kernel.getVolume(result.geometry_id),want,1e-5);EXPECT_EQ(stats.generator_calls,kind=="HOLE"?4U:3U);EXPECT_TRUE(result.feature_results.back().topology_history_complete);
 }
}
}
