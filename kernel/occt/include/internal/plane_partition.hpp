#pragma once

#include <BRepTools_History.hxx>
#include <TopoDS_Shape.hxx>
#include <gp_Pln.hxx>

namespace occccad::kernel::detail {

// Cut one component. Each signed side may contain multiple connected solids.
// Business Body identities are assigned by the document, never by TopExp order.
struct PlanePartition {
    TopoDS_Shape positive, negative;
    Handle(BRepTools_History) history;
};

PlanePartition partition_solid(const TopoDS_Shape& input, const gp_Pln& plane,
                               const TopoDS_Shape& componentFace = {}, bool keepOther = false,
                               bool keepNegative = false,const TopoDS_Shape& surface = {});

}  // namespace occccad::kernel::detail
