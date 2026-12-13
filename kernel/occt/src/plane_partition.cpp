#include "plane_partition.hpp"

#include <BOPAlgo_Splitter.hxx>
#include <BRepBuilderAPI_MakeFace.hxx>
#include <BRepCheck_Analyzer.hxx>
#include <BRep_Builder.hxx>
#include <TopExp.hxx>
#include <TopoDS.hxx>
#include <TopoDS_Compound.hxx>

#include <vector>

#include "solid_material.hpp"

namespace occccad::kernel::detail {

PlanePartition partition_solid(const TopoDS_Shape& input, const gp_Pln& plane,
                               const TopoDS_Shape& componentFace, bool keepOther,
                               bool keepNegative,const TopoDS_Shape& surface) {
    TopTools_IndexedMapOfShape solids;
    TopExp::MapShapes(input, TopAbs_SOLID, solids);
    TopoDS_Shape component;
    if (componentFace.IsNull()) {
        if (solids.Extent() != 1)
            throw std::invalid_argument("SPLIT_COMPONENT_FACE_REQUIRED");
        component = solids(1);
    } else {
        TopTools_IndexedDataMapOfShapeListOfShape owners;
        TopExp::MapShapesAndUniqueAncestors(input, TopAbs_FACE, TopAbs_SOLID, owners);
        if (!owners.Contains(componentFace) || owners.FindFromKey(componentFace).Extent() != 1)
            throw std::invalid_argument("SPLIT_COMPONENT_FACE_AMBIGUOUS");
        component = owners.FindFromKey(componentFace).First();
    }
    BOPAlgo_Splitter splitter;
    splitter.SetNonDestructive(true);
    splitter.AddArgument(component);
    TopoDS_Shape tool=surface;
    if(tool.IsNull())tool=BRepBuilderAPI_MakeFace(plane).Face();
    splitter.AddTool(tool);
    splitter.Perform();
    if (splitter.HasErrors() || splitter.HasWarnings())
        throw std::runtime_error("SPLIT_PARTITION_FAILED");
    std::vector<TopoDS_Shape> positive, negative;
    // Classify using the oriented image of the cutting face in each cell.
    // A cell on the positive side has its exterior normal opposed to the tool.
    TopTools_IndexedMapOfShape images;
    if (!surface.IsNull()) {
        images.Add(surface);
        for (const auto& image : splitter.Modified(surface))
            if (image.ShapeType() == TopAbs_FACE)
                images.Add(image);
    }
    for (TopExp_Explorer it(splitter.Shape(), TopAbs_SOLID); it.More(); it.Next()) {
        auto solid = TopoDS::Solid(it.Current());
        if (!BRepCheck_Analyzer(solid).IsValid())
            throw std::runtime_error("SPLIT_INVALID_RESULT");
        if (!surface.IsNull()) {
            int side = 0;
            for (TopExp_Explorer f(solid, TopAbs_FACE); f.More(); f.Next()) {
                if (!images.Contains(f.Current()))
                    continue;
                const auto& cut = images.FindKey(images.FindIndex(f.Current()));
                const int current = cut.Orientation() == f.Current().Orientation() ? -1 : 1;
                if (side && side != current)
                    throw std::invalid_argument("SPLIT_SURFACE_AMBIGUOUS");
                side = current;
            }
            if (!side)
                throw std::invalid_argument("SPLIT_SURFACE_INCOMPLETE");
            (side > 0 ? positive : negative).push_back(solid);
            continue;
        }
        const bool classified = visit_solid_material(solid, [&](const gp_Pnt& witness) {
            const auto height =
                gp_Vec(plane.Location(), witness).Dot(gp_Vec(plane.Axis().Direction()));
            if (std::abs(height) <= Precision::Confusion())
                return false;
            auto& side = height > 0 ? positive : negative;
            side.push_back(solid);
            return true;
        });
        if (!classified)
            throw std::runtime_error("SPLIT_UNCLASSIFIED_CELL");
    }
    if (positive.empty() || negative.empty())
        throw std::invalid_argument("SPLIT_PLANE_MISSES_MATERIAL");
    if (keepOther) {
        auto& retained = keepNegative ? negative : positive;
        for (int i = 1; i <= solids.Extent(); ++i)
            if (!solids(i).IsSame(component))
                retained.push_back(solids(i));
    }
    const auto group = [](const std::vector<TopoDS_Shape>& pieces) -> TopoDS_Shape {
        if (pieces.size() == 1)
            return pieces.front();
        BRep_Builder builder;
        TopoDS_Compound compound;
        builder.MakeCompound(compound);
        for (const auto& piece : pieces)
            builder.Add(compound, piece);
        return compound;
    };
    return {group(positive), group(negative), splitter.History()};
}

}  // namespace occccad::kernel::detail
