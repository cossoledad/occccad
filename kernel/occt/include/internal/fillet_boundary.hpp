#pragma once
#include <BRepTools_History.hxx>
#include <TopoDS_Shape.hxx>
#include <Message_ProgressRange.hxx>

#include <string>
#include <vector>
class BRepFilletAPI_MakeFillet;

namespace occccad::kernel::detail {
// Compose only real removals; fillet IsDeleted also reports live edges/vertices.
Handle(BRepTools_History) fillet_history(const TopoDS_Shape& input, BRepFilletAPI_MakeFillet& algorithm);
struct FilletBoundaryResult {
    TopoDS_Shape shape;
    Handle(BRepTools_History) history;
    std::vector<std::string> diagnostics;
    bool IsDone() const { return !shape.IsNull(); }
    const TopoDS_Shape& Shape() const { return shape; }
    const TopTools_ListOfShape& Modified(const TopoDS_Shape& s) { return history->Modified(s); }
    const TopTools_ListOfShape& Generated(const TopoDS_Shape& s) { return history->Generated(s); }
    bool IsDeleted(const TopoDS_Shape& s) { return history->IsRemoved(s); }
};
// Only analytic, locally bounded constructions. Empty means unsupported, not success.
FilletBoundaryResult rebuild_fillet_boundary(const TopoDS_Shape& input,
                                             const std::vector<TopoDS_Shape>& selected,
                                             double radius, const Message_ProgressRange& progress = {});
}  // namespace occccad::kernel::detail
