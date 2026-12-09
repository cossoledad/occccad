#include <BRepTools.hxx>
#include <BRep_Builder.hxx>
#include <STEPCAFControl_Reader.hxx>
#include <STEPCAFControl_Writer.hxx>
#include <STEPConstruct_ExternRefs.hxx>
#include <TCollection_AsciiString.hxx>
#include <TDF_LabelSequence.hxx>
#include <TDF_Tool.hxx>
#include <TDataStd_Name.hxx>
#include <TDocStd_Document.hxx>
#include <TopoDS_Compound.hxx>
#include <XCAFDoc_DocumentTool.hxx>
#include <XCAFDoc_ShapeTool.hxx>
#include <XCAFDoc_ColorTool.hxx>
#include <Quantity_Color.hxx>
#include <Quantity_ColorRGBA.hxx>
#include <TopoDS_Iterator.hxx>
#include <TopExp.hxx>
#include <TopExp_Explorer.hxx>
#include <TopTools_IndexedMapOfShape.hxx>
#include <gp_Quaternion.hxx>
#include <StepData_StepModel.hxx>
#include <HeaderSection_FileSchema.hxx>
#include <BRep_Tool.hxx>
#include <BRepBuilderAPI_Copy.hxx>
#include <TopoDS.hxx>
#include <DESTEP_Parameters.hxx>

#include "internal/occt_kernel.hpp"

#include <cmath>
#include <functional>
#include <map>
#include <set>
#include <sstream>
#include <iomanip>

namespace occccad::kernel {
namespace {
std::string label_id(const TDF_Label& label) {
    TCollection_AsciiString entry;
    TDF_Tool::Entry(label, entry);
    return entry.ToCString();
}
std::string label_name(const TDF_Label& label, const std::string& fallback) {
    Handle(TDataStd_Name) name;
    if (!label.FindAttribute(TDataStd_Name::GetID(), name))
        return fallback;
    const auto& value = name->Get();
    std::string utf8(static_cast<size_t>(value.LengthOfCString()) + 1U, '\0');
    Standard_PCharacter buffer = utf8.data();
    const auto size = value.ToUTF8CString(buffer);
    utf8.resize(static_cast<size_t>(size));
    return utf8.empty() ? fallback : utf8;
}
PlacedGeometry pose(const TopLoc_Location& location) {
    const auto& tr = location.Transformation();
    const auto t = tr.TranslationPart();
    const auto q = tr.GetRotation();
    return {"", {t.X(), t.Y(), t.Z()}, {q.X(), q.Y(), q.Z(), q.W()}};
}
TopLoc_Location location(const PlacedGeometry& p) {
    const double n = p.rotation.x * p.rotation.x + p.rotation.y * p.rotation.y +
                     p.rotation.z * p.rotation.z + p.rotation.w * p.rotation.w;
    if (!std::isfinite(n) || std::abs(n - 1.0) > 1e-6 || !std::isfinite(p.translation.x) ||
        !std::isfinite(p.translation.y) || !std::isfinite(p.translation.z))
        throw std::invalid_argument("EXCHANGE_INVALID_PLACEMENT");
    gp_Trsf tr;
    tr.SetRotation(gp_Quaternion(p.rotation.x, p.rotation.y, p.rotation.z, p.rotation.w));
    tr.SetTranslationPart(gp_Vec(p.translation.x, p.translation.y, p.translation.z));
    return TopLoc_Location(tr);
}
void name(const TDF_Label& label, const std::string& value) {
    TDataStd_Name::Set(label, TCollection_ExtendedString(value.c_str(), true));
}
std::string color_hex(const Quantity_Color& color) {
    double r, g, b;
    color.Values(r, g, b, Quantity_TOC_sRGB);
    std::ostringstream out;
    out << '#' << std::hex << std::setfill('0');
    for (auto channel : {r, g, b}) out << std::setw(2) << int(std::lround(channel * 255));
    return out.str();
}
Quantity_Color color_value(const std::string& value) {
    if (value.size() != 7 || value[0] != '#' || value.find_first_not_of("0123456789abcdefABCDEF", 1) != std::string::npos)
        throw std::invalid_argument("EXCHANGE_INVALID_COLOR");
    const auto rgb = std::stoul(value.substr(1), nullptr, 16);
    return Quantity_Color(double((rgb >> 16) & 255) / 255, double((rgb >> 8) & 255) / 255,
                          double(rgb & 255) / 255, Quantity_TOC_sRGB);
}
double opacity_value(const std::optional<double>& value) {
    const auto alpha = value.value_or(1.0);
    if (!std::isfinite(alpha) || alpha < 0.0 || alpha > 1.0)
        throw std::invalid_argument("EXCHANGE_INVALID_OPACITY");
    return alpha;
}
Quantity_ColorRGBA color_rgba(const std::string& color, const std::optional<double>& opacity) {
    return Quantity_ColorRGBA(color_value(color.empty() ? "#98a8b8" : color), static_cast<float>(opacity_value(opacity)));
}
ExchangeAppearance read_colors(const TopoDS_Shape& shape, const TDF_Label& label,
                              const Handle(XCAFDoc_ColorTool)& colors) {
    ExchangeAppearance out;
    TopTools_IndexedMapOfShape faces;
    TopExp::MapShapes(shape, TopAbs_FACE, faces);
    Quantity_ColorRGBA color;
    if (colors->GetColor(label, XCAFDoc_ColorSurf, color) || colors->GetColor(label, XCAFDoc_ColorGen, color) || (faces.IsEmpty() && colors->GetColor(label, XCAFDoc_ColorCurv, color))) {
        out.color = color_hex(color.GetRGB());
        if (color.Alpha() < 1.0f) out.opacity = color.Alpha();
    }
    struct Style { std::string color; double opacity = 1; };
    std::map<uint64_t, Style> values;
    std::function<void(const TopoDS_Shape&, Style, unsigned)> visit;
    visit = [&](const TopoDS_Shape& current, Style inherited, unsigned depth) {
        if (depth > 128) throw std::invalid_argument("EXCHANGE_SHAPE_DEPTH_LIMIT");
        Quantity_ColorRGBA own;
        if (colors->GetColor(current, XCAFDoc_ColorSurf, own) || colors->GetColor(current, XCAFDoc_ColorGen, own))
            inherited = {color_hex(own.GetRGB()), own.Alpha()};
        if (current.ShapeType() == TopAbs_FACE) {
            const auto id = static_cast<uint64_t>(faces.FindIndex(current));
            if (!inherited.color.empty() && (inherited.color != out.color || inherited.opacity != out.opacity.value_or(1.0)))
                values[id] = inherited;
            return;
        }
        for (TopoDS_Iterator it(current); it.More(); it.Next()) visit(it.Value(), inherited, depth + 1);
    };
    visit(shape, {out.color, out.opacity.value_or(1.0)}, 0);
    for (const auto& [id, value] : values) {
        std::optional<double> opacity;
        if (value.opacity != out.opacity.value_or(1.0)) opacity = value.opacity;
        out.faces.push_back({id, value.color, opacity});
    }
    return out;
}
std::string label_color(const TDF_Label& label, const Handle(XCAFDoc_ColorTool)& colors) {
    Quantity_ColorRGBA color;
    return colors->GetColor(label, XCAFDoc_ColorSurf, color) || colors->GetColor(label, XCAFDoc_ColorGen, color)
        ? color_hex(color.GetRGB()) : "";
}
std::optional<double> label_opacity(const TDF_Label& label, const Handle(XCAFDoc_ColorTool)& colors) {
    Quantity_ColorRGBA color;
    if (colors->GetColor(label, XCAFDoc_ColorSurf, color) || colors->GetColor(label, XCAFDoc_ColorGen, color))
        return color.Alpha();
    return {};
}
void write_colors(const TopoDS_Shape& shape, const TDF_Label& label, const ExchangeAppearance& appearance,
                  const Handle(XCAFDoc_ShapeTool)& shapes, const Handle(XCAFDoc_ColorTool)& colors,
                  const TDF_Label& owner = {}) {
    if (!appearance.color.empty() || appearance.opacity) {
        colors->SetColor(label, color_rgba(appearance.color, appearance.opacity), XCAFDoc_ColorSurf);
        if (!TopExp_Explorer(shape,TopAbs_FACE).More()) colors->SetColor(label,color_rgba(appearance.color,appearance.opacity),XCAFDoc_ColorCurv);
    }
    TopTools_IndexedMapOfShape faces;
    TopExp::MapShapes(shape, TopAbs_FACE, faces);
    std::set<uint64_t> seen;
    for (const auto& face : appearance.faces) {
        if (face.local_id == 0 || face.local_id > static_cast<uint64_t>(faces.Extent()) || !seen.insert(face.local_id).second)
            throw std::invalid_argument("EXCHANGE_INVALID_COLOR_LOCATOR:face=" + std::to_string(face.local_id) + ":faces=" + std::to_string(faces.Extent()));
        const auto target = shapes->AddSubShape(owner.IsNull() ? label : owner, faces(static_cast<int>(face.local_id)));
        if (target.IsNull()) throw std::invalid_argument("EXCHANGE_COLOR_SUBSHAPE_FAILED");
        colors->SetColor(target, color_rgba(face.color.empty() ? appearance.color : face.color, face.opacity.has_value() ? face.opacity : appearance.opacity), XCAFDoc_ColorSurf);
    }
}
}  // namespace
std::vector<ExchangeBody> OcctKernel::importElements(const ExchangeDefinition& definition) {
    const auto& root = analysis_shape(definition.geometry_id);
    if (root.ShapeType() != TopAbs_COMPOUND)
        return {};
    std::vector<TopoDS_Shape> geometry, solids;
    // A compound is a container. Descending through a face would also import
    // its trimming edges and vertices as independent design geometry.
    std::function<void(const TopoDS_Shape&, unsigned)> collect = [&](const TopoDS_Shape& shape,
                                                                     unsigned depth) {
        if (depth > 128 || geometry.size() + solids.size() > 16384)
            throw std::invalid_argument("EXCHANGE_ELEMENT_BUDGET");
        if (shape.ShapeType() == TopAbs_COMPOUND) {
            for (TopoDS_Iterator it(shape); it.More(); it.Next())
                collect(it.Value(), depth + 1);
        } else if (shape.ShapeType() == TopAbs_SOLID || shape.ShapeType() == TopAbs_COMPSOLID)
            solids.push_back(shape);
        else
            geometry.push_back(shape);
    };
    collect(root, 0);
    if (geometry.empty() || (geometry.size() == 1 && solids.empty()))
        return {};
    if (!solids.empty()) {
        BRep_Builder builder;
        TopoDS_Compound material;
        builder.MakeCompound(material);
        for (const auto& solid : solids)
            builder.Add(material, solid);
        geometry.insert(geometry.begin(), material);
    }
    TopTools_IndexedMapOfShape all_faces;
    TopExp::MapShapes(root, TopAbs_FACE, all_faces);
    std::map<uint64_t, ExchangeFaceColor> colors;
    for (const auto& item : definition.appearance.faces)
        colors.emplace(item.local_id, item);
    std::vector<ExchangeBody> result;
    unsigned curve = 0, sheet = 0, point = 0;
    for (const auto& shape : geometry) {
        ExchangeBody element;
        element.geometry_id = store_exchange_shape(shape);
        element.visible = definition.visible;
        element.appearance.color = definition.appearance.color;
        element.appearance.opacity = definition.appearance.opacity;
        if (shape.ShapeType() == TopAbs_VERTEX)
            element.name = "Point." + std::to_string(++point);
        else if (shape.ShapeType() == TopAbs_EDGE || shape.ShapeType() == TopAbs_WIRE)
            element.name = "Curve." + std::to_string(++curve);
        else if (shape.ShapeType() == TopAbs_FACE || shape.ShapeType() == TopAbs_SHELL)
            element.name = "Surface." + std::to_string(++sheet);
        else
            element.name = definition.name;
        TopTools_IndexedMapOfShape faces;
        TopExp::MapShapes(shape, TopAbs_FACE, faces);
        for (int i = 1; i <= faces.Extent(); ++i) {
            const auto color = colors.find(all_faces.FindIndex(faces(i)));
            if (color == colors.end())
                continue;
            auto item = color->second;
            item.local_id = i;
            element.appearance.faces.push_back(item);
        }
        result.push_back(std::move(element));
    }
    return result;
}

ExchangeGraph OcctKernel::readStepGraph(const std::string& path) {
    Handle(TDocStd_Document) doc = new TDocStd_Document("BinXCAF");
    XCAFDoc_DocumentTool::SetLengthUnit(doc, 1.0, UnitsMethods_LengthUnit_Millimeter);
    STEPCAFControl_Reader reader;
    reader.SetNameMode(true);
    reader.SetColorMode(true);
    // These categories have no application data model. Parsing their STEP
    // references remains necessary, but building unused XDE PMI/views is not.
    reader.SetGDTMode(false);
    reader.SetViewMode(false);
    reader.SetMatMode(false);
    DESTEP_Parameters read_parameters;
    read_parameters.ReadTessellated = DESTEP_Parameters::RWMode_Tessellated_Off;
    read_parameters.ReadSubshapeNames = true;
    if (reader.ReadFile(path.c_str(), read_parameters) != IFSelect_RetDone)
        throw std::invalid_argument("STEP_XDE_READ_FAILED");
    STEPConstruct_ExternRefs refs(reader.Reader().WS());
    refs.LoadExternRefs();
    ExchangeGraph graph;
    const auto model = reader.Reader().StepModel();
    const auto schema = Handle(HeaderSection_FileSchema)::DownCast(model->HeaderEntity(STANDARD_TYPE(HeaderSection_FileSchema)));
    if (!schema.IsNull()) {
        for (int i = 1; i <= schema->NbSchemaIdentifiers(); ++i) {
            if (!graph.source_schema.empty()) graph.source_schema += "; ";
            graph.source_schema += schema->SchemaIdentifiersValue(i)->ToCString();
        }
    }
    uint64_t pmi = 0, unknown = 0, tessellated = 0, layers = 0;
    for (int i = 1; i <= model->NbEntities(); ++i) {
        const auto entity = model->Value(i);
        if (entity.IsNull()) continue;
        const std::string type = entity->DynamicType()->Name();
        if (type.find("StepDimTol_") == 0 || type.find("AnnotationOccurrence") != std::string::npos ||
            type.find("DraughtingCallout") != std::string::npos) ++pmi;
        if (type == "StepData_UndefinedEntity") ++unknown;
        if (type == "StepVisual_TessellatedSolid" || type == "StepVisual_TessellatedShell" || type == "StepVisual_TriangulatedFace" || type == "StepVisual_ComplexTriangulatedFace") ++tessellated;
        if (type == "StepVisual_PresentationLayerAssignment") ++layers;
    }
    if (pmi) graph.warnings.push_back({"STEP_PMI_SKIPPED", "PMI data was not created", "", pmi});
    if (unknown) graph.warnings.push_back({"STEP_UNSUPPORTED_ENTITIES", "Unsupported STEP entities were skipped", "", unknown});
    if (tessellated) graph.warnings.push_back({"STEP_TESSELLATED_GEOMETRY_SKIPPED", "Tessellated-only geometry has no editable BREP representation and was skipped", "", tessellated});
    if (layers) graph.warnings.push_back({"STEP_LAYERS_SKIPPED", "Source layer assignments were not created", "", layers});
    if (refs.NbExternRefs() > 0) {
        // STEPCAF Transfer recursively opens filenames from the source. The
        // standalone STEP reader only transfers embedded geometry, so preserve
        // that content without resolving untrusted external paths or URLs.
        graph.warnings.push_back({"STEP_EXTERNAL_REFERENCES_SKIPPED", "External files were not loaded; embedded geometry is imported as one Part without assembly metadata", "", static_cast<uint64_t>(refs.NbExternRefs())});
        const auto transferred=reader.ChangeReader().TransferRoots();
        if (!transferred) graph.warnings.push_back({"STEP_NO_TRANSFERABLE_GEOMETRY", "No embedded transferable geometry was produced", "", 1});
        ExchangeDefinition embedded;
        embedded.id="embedded-content";embedded.kind="PART";
        const auto shape=reader.Reader().OneShape();
        embedded.empty=shape.IsNull();
        if (!embedded.empty) embedded.geometry_id=store_exchange_shape(shape);
        graph.definitions.push_back(embedded);
        graph.roots.push_back({"root",embedded.id,"",{}});
        return graph;
    }
    // Supplementary curves may belong only to unsupported graphical PMI. A
    // readable file with no XDE shape roots still gets an empty document; the
    // presence of a GEOMETRIC_CURVE_SET alone is not evidence of corrupt BREP.
    if (!reader.Transfer(doc))
        graph.warnings.push_back({"STEP_NO_TRANSFERABLE_GEOMETRY", "No transferable geometry was produced", "", 1});
    const auto tool = XCAFDoc_DocumentTool::ShapeTool(doc->Main());
    const auto colors = XCAFDoc_DocumentTool::ColorTool(doc->Main());
    std::map<std::string, int> state;
    std::function<std::string(TDF_Label, unsigned)> visit;
    visit = [&](TDF_Label label, unsigned depth) -> std::string {
        if (depth > 128 || graph.definitions.size() > 100000)
            throw std::invalid_argument("EXCHANGE_GRAPH_LIMIT");
        TDF_Label referred;
        if (tool->GetReferredShape(label, referred))
            label = referred;
        const auto id = label_id(label);
        if (state[id] == 1)
            throw std::invalid_argument("EXCHANGE_REFERENCE_CYCLE");
        if (state[id] == 2)
            return id;
        state[id] = 1;
        ExchangeDefinition def;
        def.id = id;
        def.name = label_name(label, "Part");
        def.visible = colors->IsVisible(label);
        if (tool->IsAssembly(label)) {
            def.kind = "PRODUCT";
            TDF_LabelSequence children;
            tool->GetComponents(label, children, false);
            for (int i = 1; i <= children.Length(); ++i) {
                const auto child = children.Value(i);
                const auto target = visit(child, depth + 1);
                def.children.push_back({label_id(child), target,
                                        label_name(child, "Instance " + std::to_string(i)),
                                        pose(tool->GetLocation(child)), label_color(child, colors), label_opacity(child, colors)});
                def.children.back().visible = colors->IsVisible(child);
            }
        } else {
            def.kind = "PART";
            auto shape = tool->GetShape(label);
            if (shape.IsNull()) {
                def.empty = true;
            } else {
            def.appearance = read_colors(shape, label, colors);
            // Reference locations live on occurrences, never in definition geometry.
            shape.Location(TopLoc_Location());
            def.geometry_id = store_exchange_shape(shape);
            }
        }
        graph.definitions.push_back(std::move(def));
        state[id] = 2;
        return id;
    };
    TDF_LabelSequence roots;
    tool->GetFreeShapes(roots);
    for (int i = 1; i <= roots.Length(); ++i) {
        const auto label = roots.Value(i);
        const auto id = visit(label, 0);
        graph.roots.push_back({"root/" + label_id(label), id, label_name(label, "Root"),
                               pose(tool->GetLocation(label))});
        graph.roots.back().visible = colors->IsVisible(label);
    }
    if (graph.roots.empty()) {
        ExchangeDefinition empty;
        empty.id = "source-empty";
        empty.kind = "PART";
        empty.empty = true;
        graph.definitions.push_back(empty);
        graph.roots.push_back({"root", empty.id, "", {}});
    }
    return graph;
}
std::vector<uint8_t> OcctKernel::writeStepGraph(const ExchangeGraph& graph) {
    if (graph.definitions.empty() || graph.roots.empty())
        throw std::invalid_argument("EXCHANGE_EMPTY_GRAPH");
    Handle(TDocStd_Document) doc = new TDocStd_Document("BinXCAF");
    XCAFDoc_DocumentTool::SetLengthUnit(doc, 1.0, UnitsMethods_LengthUnit_Millimeter);
    const auto tool = XCAFDoc_DocumentTool::ShapeTool(doc->Main());
    const auto colors = XCAFDoc_DocumentTool::ColorTool(doc->Main());
    std::map<std::string, const ExchangeDefinition*> definitions;
    std::map<std::string, TDF_Label> labels;
    std::set<std::string> visiting;
    for (const auto& def : graph.definitions)
        if (def.id.empty() || !definitions.emplace(def.id, &def).second)
            throw std::invalid_argument("EXCHANGE_DUPLICATE_DEFINITION");
    std::function<TDF_Label(const std::string&, unsigned)> build;
    build = [&](const std::string& id, unsigned depth) -> TDF_Label {
        if (depth > 128 || visiting.count(id))
            throw std::invalid_argument("EXCHANGE_REFERENCE_CYCLE");
        if (labels.count(id))
            return labels.at(id);
        if (!definitions.count(id))
            throw std::invalid_argument("EXCHANGE_MISSING_DEFINITION");
        visiting.insert(id);
        const auto& def = *definitions.at(id);
        const auto label = tool->NewShape();  // Never AddShape's geometry-based deduplication.
        if (def.kind == "PART") {
            // XDE/STEP indexes TopoDS identity as well as labels. Distinct
            // business definitions can share BREP content but must not share a
            // TShape, otherwise the writer coalesces names/styles/visibility.
            // Copy topology directly; do not serialize and parse BREP again.
            const auto shape = BRepBuilderAPI_Copy(analysis_shape(def.geometry_id), false, false).Shape();
            if (shape.IsNull() || !def.children.empty())
                throw std::invalid_argument("EXCHANGE_INVALID_PART");
            tool->SetShape(label, shape);
            write_colors(shape, label, def.appearance, tool, colors);
            // Use actual subshape relationships in the combined export shape.
            // Body/face locators never become persistent identity.
            TopoDS_Iterator children(shape);
            for (const auto& body : def.bodies) {
                if (!children.More()) throw std::invalid_argument("EXCHANGE_BODY_SHAPE_MISMATCH");
                const auto subshape = children.Value();
                const auto sublabel = tool->AddSubShape(label, subshape);
                if (sublabel.IsNull()) throw std::invalid_argument("EXCHANGE_BODY_SUBSHAPE_FAILED");
                write_colors(subshape, sublabel, body.appearance, tool, colors, label);
                if (!body.name.empty()) name(sublabel, body.name);
                colors->SetVisibility(sublabel, body.visible);
                children.Next();
            }
        } else if (def.kind == "PRODUCT") {
            TopoDS_Compound compound;
            BRep_Builder builder;
            builder.MakeCompound(compound);
            tool->SetShape(label, compound);
            std::set<std::string> ids;
            for (const auto& child : def.children) {
                if (child.id.empty() || !ids.insert(child.id).second)
                    throw std::invalid_argument("EXCHANGE_DUPLICATE_OCCURRENCE");
                auto instance = tool->AddComponent(label, build(child.definition_id, depth + 1),
                                                   location(child.placement));
                name(instance, child.name);
                if (!child.color.empty() || child.opacity) colors->SetColor(instance, color_rgba(child.color, child.opacity), XCAFDoc_ColorSurf);
                colors->SetVisibility(instance, child.visible);
            }
        } else
            throw std::invalid_argument("EXCHANGE_INVALID_KIND");
        name(label, def.name);
        colors->SetVisibility(label, def.visible);
        labels[id] = label;
        visiting.erase(id);
        return label;
    };
    TDF_LabelSequence roots;
    TDF_Label container;
    if (graph.roots.size() > 1) {
        container = tool->NewShape();
        TopoDS_Compound compound;
        BRep_Builder builder;
        builder.MakeCompound(compound);
        tool->SetShape(container, compound);
        name(container, "Assembly");
    }
    for (const auto& root : graph.roots) {
        auto label = build(root.definition_id, 0);
        const auto rootLocation = location(root.placement);
        if (!container.IsNull()) {
            const auto component = tool->AddComponent(container, label, rootLocation);
            name(component, root.name);
            if (!root.color.empty() || root.opacity) colors->SetColor(component, color_rgba(root.color, root.opacity), XCAFDoc_ColorSurf);
            colors->SetVisibility(component, root.visible);
            continue;
        }
        const auto& p = root.placement;
        if (p.translation.x != 0 || p.translation.y != 0 || p.translation.z != 0 ||
            p.rotation.x != 0 || p.rotation.y != 0 || p.rotation.z != 0 || !root.color.empty() || root.opacity || !root.visible) {
            auto wrapper = tool->NewShape();
            TopoDS_Compound compound;
            BRep_Builder builder;
            builder.MakeCompound(compound);
            tool->SetShape(wrapper, compound);
            const auto component = tool->AddComponent(wrapper, label, rootLocation);
            name(component, root.name);
            if (!root.color.empty() || root.opacity) colors->SetColor(component, color_rgba(root.color, root.opacity), XCAFDoc_ColorSurf);
            colors->SetVisibility(component, root.visible);
            name(wrapper, root.name);
            label = wrapper;
        }
        roots.Append(label);
    }
    if (!container.IsNull())
        roots.Append(container);
    tool->UpdateAssemblies();
    STEPCAFControl_Writer writer;
    writer.SetNameMode(true);
    writer.SetColorMode(true);
    DESTEP_Parameters parameters;
    parameters.WriteSchema = graph.step_schema == "AP242" || graph.step_schema.empty()
        ? DESTEP_Parameters::WriteMode_StepSchema_AP242DIS : DESTEP_Parameters::WriteMode_StepSchema_AP214IS;
    if (!graph.step_schema.empty() && graph.step_schema != "AP242" && graph.step_schema != "AP214IS")
        throw std::invalid_argument("EXCHANGE_INVALID_STEP_SCHEMA");
    parameters.WriteUnit = UnitsMethods_LengthUnit_Millimeter;
    parameters.WriteSubshapeNames = true;
    parameters.WriteSurfaceCurMode = true;
    parameters.WriteTessellated = DESTEP_Parameters::RWMode_Tessellated_Off;
    if (!writer.Transfer(roots, parameters, STEPControl_AsIs))
        throw std::runtime_error("STEP_XDE_EXPORT_TRANSFER_FAILED");
    std::ostringstream stream;
    if (writer.WriteStream(stream) != IFSelect_RetDone)
        throw std::runtime_error("STEP_XDE_EXPORT_WRITE_FAILED");
    const auto bytes = stream.str();
    return {bytes.begin(), bytes.end()};
}
}  // namespace occccad::kernel
