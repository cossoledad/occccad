package workspace

import (
	"fmt"
	"strconv"
	"strings"

	"github.com/occccad/occccad/internal/geometry"
	"github.com/occccad/occccad/internal/modelcore"
	"github.com/occccad/occccad/internal/visual"
)

const SketchSchemaVersion = uint32(2)

type BooleanResultSelection = modelcore.BooleanResultSelection

type Mesh = visual.Mesh
type MeshEdge = visual.Edge
type TopologyPoint = visual.Point

type TopologyElementProperties struct {
	RecognizedKind      string                         `json:"recognizedKind,omitempty"`
	CoaxialFaces        []uint64                       `json:"coaxialFaces,omitempty"`
	TangentFaces        []uint64                       `json:"tangentFaces,omitempty"`
	Element             *ElementPresentation           `json:"element,omitempty"`
	GeometryKey         string                         `json:"geometryKey"`
	GeometryID          string                         `json:"geometryId"`
	Kind                string                         `json:"kind"`
	LocalID             uint64                         `json:"localId"`
	GeometryType        string                         `json:"geometryType"`
	BBox                map[string]any                 `json:"bbox,omitempty"`
	Point               *[3]float64                    `json:"point,omitempty"`
	Properties          map[string]any                 `json:"properties"`
	WorkerID            string                         `json:"workerId"`
	OCCTVersion         string                         `json:"occtVersion"`
	NamingDiagnostic    *NamingAvailability            `json:"namingDiagnostic,omitempty"`
	NamingStatus        string                         `json:"namingStatus"`
	PersistentSelection *modelcore.PersistentSelection `json:"persistentSelection,omitempty"`
	NamingResolution    *modelcore.SelectionResolution `json:"namingResolution,omitempty"`
}

type Artifact struct {
	Result         *modelcore.GeometryResultReference `json:"result,omitempty"`
	GeometryDomain string                             `json:"geometryDomain,omitempty"`

	DisplayStageFeatureID string                    `json:"displayStageFeatureId,omitempty"`
	VisualNamingDigest    string                    `json:"visualNamingDigest,omitempty"`
	BodyID                string                    `json:"bodyId,omitempty"`
	Naming                NamingAvailability        `json:"naming"`
	GeometryKey           string                    `json:"geometryKey"`
	GeometryID            string                    `json:"geometryId"`
	Mesh                  Mesh                      `json:"-"` // decoded consumer-local GLB data, never DocumentView JSON
	Representations       map[string]Representation `json:"representations"`
	TriangleCount         uint64                    `json:"triangleCount"`
	DisplayVertexCount    uint64                    `json:"displayVertexCount"`
	RepresentationKind    string                    `json:"representationKind"`
	BBox                  map[string]any            `json:"bbox"`
	Topology              map[string]any            `json:"topology"`
	ValidationPolicy      string                    `json:"validationPolicy"`
	OCCTVersion           string                    `json:"occtVersion"`
	GLBBytes              int                       `json:"glbBytes"`
	BRepBytes             int                       `json:"brepBytes"`
	EvaluatorVersion      string                    `json:"evaluatorVersion"`
	WorkerID              string                    `json:"workerId"`
	StorageState          string                    `json:"storageState"`
	CreatedAt             string                    `json:"createdAt"`
	Visualization         VisualizationManifest     `json:"visualization"`
}

// DatumReference identifies local design input, never a mesh index or display name.
type DatumReference struct {
	Kind            string                         `json:"kind"` // PLANE | AXIS | AXIS_SYSTEM | POINT | SKETCH_LINE | TOPOLOGY
	EntityID        string                         `json:"entityId,omitempty"`
	Axis            string                         `json:"axis,omitempty"`
	FeatureID       string                         `json:"featureId,omitempty"` // sketch owner or exact topology source stage
	Selection       *modelcore.PersistentSelection `json:"selection,omitempty"`
	SourceVersionID string                         `json:"sourceVersionId,omitempty"`
}
type DatumTransform struct {
	Source               DatumReference  `json:"source"`
	RotationAxis         *DatumReference `json:"rotationAxis,omitempty"`
	TranslationDirection *DatumReference `json:"translationDirection,omitempty"`
	Angle                float64         `json:"angle"`    // degrees, resolved from existing ParameterDefinition
	Distance             float64         `json:"distance"` // mm
}
type DatumPlane struct {
	EvaluationStatus string                 `json:"evaluationStatus,omitempty"`
	Diagnostic       string                 `json:"diagnostic,omitempty"`
	Appearance       *SurfaceAppearance     `json:"appearance,omitempty"`
	GeometricalSetID string                 `json:"geometricalSetId,omitempty"`
	Construction     *ReferenceConstruction `json:"construction,omitempty"`
	Visible          *bool                  `json:"visible,omitempty"`
	Definition       *DatumTransform        `json:"definition,omitempty"`
	ID               string                 `json:"id"`
	Name             string                 `json:"name"`
	Plane            string                 `json:"plane"`
	Origin           [3]float64             `json:"origin"`
	Normal           [3]float64             `json:"normal"`
	UDirection       [3]float64             `json:"uDirection"`
	Size             float64                `json:"size"`
}

type AxisSystem struct {
	Visible        *bool           `json:"visible,omitempty"`
	PointVisible   *bool           `json:"pointVisible,omitempty"`
	AxisVisibility map[string]bool `json:"axisVisibility,omitempty"`
	ID             string          `json:"id"`
	Name           string          `json:"name"`
	Origin         [3]float64      `json:"origin"`
	XDirection     [3]float64      `json:"xDirection"`
	YDirection     [3]float64      `json:"yDirection"`
	ZDirection     [3]float64      `json:"zDirection"`
}

type DatumAxis struct {
	EvaluationStatus string                 `json:"evaluationStatus,omitempty"`
	Diagnostic       string                 `json:"diagnostic,omitempty"`
	Appearance       *SurfaceAppearance     `json:"appearance,omitempty"`
	GeometricalSetID string                 `json:"geometricalSetId,omitempty"`
	Construction     *ReferenceConstruction `json:"construction,omitempty"`
	Visible          *bool                  `json:"visible,omitempty"`
	Definition       *DatumTransform        `json:"definition,omitempty"`
	ID               string                 `json:"id"`
	Name             string                 `json:"name"`
	Origin           [3]float64             `json:"origin"`
	Direction        [3]float64             `json:"direction"`
}

type NativeSketchPublication struct {
	SketchID   string                         `json:"sketchId"`
	EntityID   string                         `json:"entityId"`
	Geometry   SketchExternalGeometrySnapshot `json:"geometry"`
	Origin     [3]float64                     `json:"origin"`
	XDirection [3]float64                     `json:"xDirection"`
	Normal     [3]float64                     `json:"normal"`
}

type PublicationTarget struct {
	SourceGeometryKey   string                         `json:"sourceGeometryKey,omitempty"`
	SketchID            string                         `json:"sketchId,omitempty"`
	EntityID            string                         `json:"entityId,omitempty"`
	EntityKind          string                         `json:"entityKind,omitempty"`
	Kind                string                         `json:"kind"` // DATUM | TOPOLOGY | BODY_RESULT | FEATURE_OUTPUT | PARAMETER
	BodyID              string                         `json:"bodyId,omitempty"`
	DatumID             string                         `json:"datumId,omitempty"`
	Axis                string                         `json:"axis,omitempty"`
	PersistentSelection *modelcore.PersistentSelection `json:"persistentSelection,omitempty"`
	SourceVersionID     string                         `json:"sourceVersionId,omitempty"`
	FeatureID           string                         `json:"featureId,omitempty"`
	OutputSlot          string                         `json:"outputSlot,omitempty"`
	ParameterID         string                         `json:"parameterId,omitempty"`
}

type PublicationContract struct {
	GeometryKind string               `json:"geometryKind,omitempty"`
	ValueType    modelcore.ValueType  `json:"valueType,omitempty"`
	Dimension    *modelcore.Dimension `json:"dimension,omitempty"`
	UnitPolicy   string               `json:"unitPolicy,omitempty"`
	Bounds       *PublicationBounds   `json:"bounds,omitempty"`
	Symmetry     string               `json:"symmetry,omitempty"`
}

type PublicationBounds struct {
	Minimum *modelcore.Quantity `json:"minimum,omitempty"`
	Maximum *modelcore.Quantity `json:"maximum,omitempty"`
}

type PublicationResolution struct {
	Element            *ElementPresentation     `json:"element,omitempty"`
	NativeSketch       *NativeSketchPublication `json:"nativeSketch,omitempty"`
	HalfAngle          float64                  `json:"halfAngle,omitempty"`
	ConeLeaf           int32                    `json:"coneLeaf,omitempty"`
	MaterialSide       int32                    `json:"materialSide,omitempty"`
	ParameterStart     *float64                 `json:"parameterStart,omitempty"`
	ParameterEnd       *float64                 `json:"parameterEnd,omitempty"`
	LengthUnit         string                   `json:"lengthUnit,omitempty"`
	Status             string                   `json:"status"` // CONNECTED | BROKEN_PUBLICATION
	CurrencyStatus     string                   `json:"currencyStatus,omitempty"`
	DiagnosticCode     string                   `json:"diagnosticCode,omitempty"`
	Diagnostic         string                   `json:"diagnostic,omitempty"`
	ResolvedVersionID  string                   `json:"resolvedVersionId,omitempty"`
	GeometryKey        string                   `json:"geometryKey,omitempty"`
	GeometryID         string                   `json:"geometryId,omitempty"`
	TopologyKind       string                   `json:"topologyKind,omitempty"`
	GeometryKind       string                   `json:"geometryKind,omitempty"`
	Symmetry           string                   `json:"symmetry,omitempty"`
	LocalID            uint64                   `json:"localId,omitempty"`
	Origin             [3]float64               `json:"origin,omitempty"`
	XDirection         [3]float64               `json:"xDirection,omitempty"`
	YDirection         [3]float64               `json:"yDirection,omitempty"`
	ZDirection         [3]float64               `json:"zDirection,omitempty"`
	Radius             float64                  `json:"radius,omitempty"`
	SourceDigest       string                   `json:"sourceDigest,omitempty"`
	Value              *modelcore.Quantity      `json:"value,omitempty"`
	ValueDigest        string                   `json:"valueDigest,omitempty"`
	ManifestDigest     string                   `json:"manifestDigest,omitempty"`
	NamingPolicyDigest string                   `json:"namingPolicyDigest,omitempty"`
	EvaluatorVersion   string                   `json:"evaluatorVersion,omitempty"`
	WorkerID           string                   `json:"workerId,omitempty"`
	OCCTVersion        string                   `json:"occtVersion,omitempty"`
}

type Publication struct {
	ID                   string                `json:"id"`
	Name                 string                `json:"name"`
	Type                 string                `json:"type"`
	SemanticPurpose      string                `json:"semanticPurpose,omitempty"`
	CompatibilityVersion string                `json:"compatibilityVersion"`
	Target               PublicationTarget     `json:"target"`
	Contract             PublicationContract   `json:"contract"`
	Resolution           PublicationResolution `json:"resolution"`
}

type ReferenceGeometry struct {
	Appearances map[string]ResolvedAppearance `json:"appearances,omitempty"`
	DatumPoints []DatumPoint                  `json:"datumPoints,omitempty"`
	DatumPlanes []DatumPlane                  `json:"datumPlanes"`
	AxisSystems []AxisSystem                  `json:"axisSystems"`
	DatumAxes   []DatumAxis                   `json:"datumAxes"`
}

// VisualizationManifest is the immutable display contract shared by a Part
// and every Product occurrence that references it. Positions are always in
// Part coordinates; occurrence transforms are applied only by the consumer.
type VisualizationManifest struct {
	Precision            string                   `json:"precision,omitempty"`
	FeatureContributions map[string]string        `json:"featureContributions,omitempty"`
	FeatureAssociations  *FeatureAssociationIndex `json:"featureAssociations,omitempty"`
	SchemaVersion        uint32                   `json:"schemaVersion"`
	ReferenceGeometry    ReferenceGeometry        `json:"referenceGeometry"`
	Primitives           []VisualPrimitive        `json:"primitives"`
}

// VisualPrimitive represents selectable non-solid geometry. POINTS,
// POLYLINE, and TRIANGLES cover sketches and form the extension boundary for
// future wire/curve/surface modules without leaking OCCT types.
type VisualPrimitive struct {
	PatternID         string             `json:"patternId,omitempty"`
	PatternMemberSlot *int               `json:"patternMemberSlot,omitempty"`
	SketchMemberID    string             `json:"sketchMemberId,omitempty"`
	PointReference    *SketchGeometryRef `json:"pointReference,omitempty"`
	ID                string             `json:"id"`
	DisplayEntityID   string             `json:"displayEntityId,omitempty"`
	FeatureID         string             `json:"featureId"`
	Kind              string             `json:"kind"`
	Semantic          string             `json:"semantic"`
	EntityType        string             `json:"entityType,omitempty"`
	Role              string             `json:"role,omitempty"`
	Status            string             `json:"status,omitempty"`
	Positions         [][3]float64       `json:"positions"`
	Label             string             `json:"label,omitempty"`
	LabelPosition     *[3]float64        `json:"labelPosition,omitempty"`
	RelatedEntityIDs  []string           `json:"relatedEntityIds,omitempty"`
	Indices           []uint32           `json:"indices,omitempty"`
	Selectable        bool               `json:"selectable"`
}

type SketchPoint2 struct {
	X float64 `json:"x"`
	Y float64 `json:"y"`
}
type SketchPlacement struct {
	Mode     string  `json:"mode"`
	X        float64 `json:"x"`
	Y        float64 `json:"y"`
	Rotation float64 `json:"rotation"` // degrees about the oriented support normal
}
type SketchSupport struct {
	SweepPath           *CurveChainReference             `json:"sweepPath,omitempty"`
	PathReferenceX      *[3]float64                      `json:"pathReferenceX,omitempty"`
	Placement           *SketchPlacement                 `json:"placement,omitempty"`
	SourceFeatureID     string                           `json:"sourceFeatureId,omitempty"`
	Type                string                           `json:"type"`
	DatumPlaneID        string                           `json:"datumPlaneId,omitempty"`
	Plane               string                           `json:"plane"`
	PersistentSelection *modelcore.PersistentSelection   `json:"persistentSelection,omitempty"`
	SourceVersionID     string                           `json:"sourceVersionId,omitempty"`
	Origin              [3]float64                       `json:"origin,omitempty"`
	XDirection          [3]float64                       `json:"xDirection,omitempty"`
	Normal              [3]float64                       `json:"normal,omitempty"`
	OrientationRule     string                           `json:"orientationRule,omitempty"`
	Status              string                           `json:"status,omitempty"`
	DiagnosticCode      string                           `json:"diagnosticCode,omitempty"`
	Diagnostic          string                           `json:"diagnostic,omitempty"`
	DependencySnapshot  *SketchSupportDependencySnapshot `json:"dependencySnapshot,omitempty"`
}
type SketchSupportDependencySnapshot struct {
	GeometryKey    string `json:"geometryKey"`
	ManifestDigest string `json:"manifestDigest"`
	PolicyDigest   string `json:"policyDigest"`
	EvidenceDigest string `json:"evidenceDigest,omitempty"`
}
type SketchEntity struct {
	Name                 string         `json:"name,omitempty"`
	StartPointID         string         `json:"startPointId,omitempty"`
	EndPointID           string         `json:"endPointId,omitempty"`
	ID                   string         `json:"id"`
	CreatedByOperationID string         `json:"createdByOperationId,omitempty"`
	SourceEntityID       string         `json:"sourceEntityId,omitempty"`
	Visible              *bool          `json:"visible,omitempty"`
	Kind                 string         `json:"kind"`
	Role                 string         `json:"role"`
	Point                *SketchPoint2  `json:"point,omitempty"`
	Start                *SketchPoint2  `json:"start,omitempty"`
	End                  *SketchPoint2  `json:"end,omitempty"`
	Center               *SketchPoint2  `json:"center,omitempty"`
	Radius               float64        `json:"radius,omitempty"`
	MajorRadius          float64        `json:"majorRadius,omitempty"`
	MinorRadius          float64        `json:"minorRadius,omitempty"`
	Rotation             float64        `json:"rotation,omitempty"`
	StartAngle           float64        `json:"startAngle,omitempty"`
	EndAngle             float64        `json:"endAngle,omitempty"`
	ControlPoints        []SketchPoint2 `json:"controlPoints,omitempty"`
	ControlPointIDs      []string       `json:"controlPointIds,omitempty"`
	PoleIDs              []string       `json:"poleIds,omitempty"`
	Degree               uint32         `json:"degree,omitempty"`
	Closed               bool           `json:"closed,omitempty"`
	Mode                 string         `json:"mode,omitempty"`
	Poles                []SketchPoint2 `json:"poles,omitempty"`
	Knots                []float64      `json:"knots,omitempty"`
	Multiplicities       []uint32       `json:"multiplicities,omitempty"`
	Weights              []float64      `json:"weights,omitempty"`
	Periodic             bool           `json:"periodic,omitempty"`
	ParameterStart       float64        `json:"parameterStart,omitempty"`
	ParameterEnd         float64        `json:"parameterEnd,omitempty"`

	Suppressed bool `json:"suppressed,omitempty"`
}
type SketchExternalGeometrySnapshot struct {
	MajorRadius float64       `json:"majorRadius,omitempty"`
	MinorRadius float64       `json:"minorRadius,omitempty"`
	Rotation    float64       `json:"rotation,omitempty"`
	StartAngle  float64       `json:"startAngle,omitempty"`
	EndAngle    float64       `json:"endAngle,omitempty"`
	Kind        string        `json:"kind"`
	Point       *SketchPoint2 `json:"point,omitempty"`
	Start       *SketchPoint2 `json:"start,omitempty"`
	End         *SketchPoint2 `json:"end,omitempty"`
	Center      *SketchPoint2 `json:"center,omitempty"`
	Radius      float64       `json:"radius,omitempty"`
}

// entity adapts the evaluated snapshot to the existing sketch geometry contract.
// The external reference remains the persistent owner; this is never a new entity.
func (s *SketchExternalGeometrySnapshot) entity(id string) SketchEntity {
	return SketchEntity{ID: id, Kind: s.Kind, Role: "CONSTRUCTION", Point: s.Point, Start: s.Start, End: s.End, Center: s.Center, Radius: s.Radius, MajorRadius: s.MajorRadius, MinorRadius: s.MinorRadius, Rotation: s.Rotation, StartAngle: s.StartAngle, EndAngle: s.EndAngle}
}

type SketchExternalGeometry struct {
	SourceFeatureID          string                           `json:"sourceFeatureId,omitempty"`
	LocalInput               *ContextInputLocalValue          `json:"localInput,omitempty"`
	ContextInputID           string                           `json:"contextInputId,omitempty"`
	Name                     string                           `json:"name,omitempty"`
	DatumReference           *DatumReference                  `json:"datumReference,omitempty"`
	ID                       string                           `json:"id"`
	ProjectionKind           string                           `json:"projectionKind"`
	GeometryKind             string                           `json:"geometryKind,omitempty"`
	PersistentSelection      modelcore.PersistentSelection    `json:"persistentSelection"`
	SourceVersionID          string                           `json:"sourceVersionId"`
	SourceDocumentID         string                           `json:"sourceDocumentId,omitempty"`
	ContextReferenceID       string                           `json:"contextReferenceId,omitempty"`
	Status                   string                           `json:"status"`
	DiagnosticCode           string                           `json:"diagnosticCode,omitempty"`
	Diagnostic               string                           `json:"diagnostic,omitempty"`
	ResolvedSourceDigest     string                           `json:"resolvedSourceDigest,omitempty"`
	Snapshot                 *SketchExternalGeometrySnapshot  `json:"snapshot,omitempty"`
	DependencySnapshot       *SketchSupportDependencySnapshot `json:"dependencySnapshot,omitempty"`
	AffectedConstraintIDs    []string                         `json:"affectedConstraintIds,omitempty"`
	AffectedProfileRegionIDs []string                         `json:"affectedProfileRegionIds,omitempty"`
	DownstreamFeatureIDs     []string                         `json:"downstreamFeatureIds,omitempty"`
}
type SketchGeometryRef struct {
	PointID           string `json:"pointId,omitempty"`
	Target            string `json:"target"`
	EntityID          string `json:"entityId,omitempty"`
	SubElement        string `json:"subElement"`
	ControlPointIndex *int   `json:"controlPointIndex,omitempty"`
	ControlPointID    string `json:"controlPointId,omitempty"`
}

// SketchPointCapture is command input, expanded into ordinary constraints.
type SketchPointCapture struct {
	Kind       string              `json:"kind"`
	References []SketchGeometryRef `json:"references"`
}
type SketchAngleSector struct {
	FirstReversed  bool `json:"firstReversed"`
	SecondReversed bool `json:"secondReversed"`
	Clockwise      bool `json:"clockwise"`
}
type SketchConstraint struct {
	AngleSector    *SketchAngleSector  `json:"angleSector,omitempty"`
	Name           string              `json:"name,omitempty"`
	SelfMirrorMode string              `json:"selfMirrorMode,omitempty"`
	ID             string              `json:"id"`
	Kind           string              `json:"kind"`
	References     []SketchGeometryRef `json:"references"`
	FixedPoint     *SketchPoint2       `json:"fixedPoint,omitempty"`
	Value          *float64            `json:"value,omitempty"`
	Unit           string              `json:"unit,omitempty"`
	ParameterID    string              `json:"parameterId,omitempty"`
	LabelPosition  *SketchPoint2       `json:"labelPosition,omitempty"`
	Internal       bool                `json:"internal,omitempty"`
	Suppressed     bool                `json:"suppressed,omitempty"`
	Reference      bool                `json:"reference,omitempty"`
}
type SketchSolveState struct {
	Status                   string                 `json:"status"`
	DefinitionStatus         string                 `json:"definitionStatus"`
	DegreesOfFreedom         int                    `json:"degreesOfFreedom"`
	Diagnostic               string                 `json:"diagnostic,omitempty"`
	ConflictingConstraintIDs []string               `json:"conflictingConstraintIds,omitempty"`
	RedundantConstraintIDs   []string               `json:"redundantConstraintIds,omitempty"`
	Components               []SketchSolveComponent `json:"components,omitempty"`
}
type SketchSolveComponent struct {
	EntityIDs        []string `json:"entityIds"`
	ConstraintIDs    []string `json:"constraintIds"`
	Status           string   `json:"status"`
	DefinitionStatus string   `json:"definitionStatus"`
	DegreesOfFreedom int      `json:"degreesOfFreedom"`
}
type SketchFeature struct {
	InterruptedHoles map[string][]string      `json:"interruptedHoles,omitempty"`
	Patterns         []SketchPattern          `json:"patterns,omitempty"`
	Offsets          []SketchOffset           `json:"offsets,omitempty"`
	SchemaVersion    uint32                   `json:"schemaVersion"`
	Support          SketchSupport            `json:"support"`
	Entities         []SketchEntity           `json:"entities"`
	ExternalGeometry []SketchExternalGeometry `json:"externalGeometry,omitempty"`
	Constraints      []SketchConstraint       `json:"constraints"`
	Solve            SketchSolveState         `json:"solve"`
}
type SketchOperation struct {
	Offset                      *SketchOffset                    `json:"offset,omitempty"`
	OffsetID                    string                           `json:"offsetId,omitempty"`
	Support                     *SketchSupport                   `json:"support,omitempty"`
	DatumReference              *DatumReference                  `json:"datumReference,omitempty"`
	PatternParameterExpressions map[string]string                `json:"patternParameterExpressions,omitempty"`
	PatternParameterSources     map[string]modelcore.ValueSource `json:"patternParameterSources,omitempty"`
	Pattern                     *SketchPattern                   `json:"pattern,omitempty"`
	PatternID                   string                           `json:"patternId,omitempty"`
	Sides                       int                              `json:"sides,omitempty"`
	Mode                        string                           `json:"mode,omitempty"`
	Type                        string                           `json:"type"`
	Entity                      *SketchEntity                    `json:"entity,omitempty"`
	Constraint                  *SketchConstraint                `json:"constraint,omitempty"`
	ParameterSource             *string                          `json:"parameterSource,omitempty"`
	ParameterKey                string                           `json:"parameterKey,omitempty"`
	RestoreMode                 string                           `json:"restoreMode,omitempty"`
	ConstraintID                string                           `json:"constraintId,omitempty"`
	Value                       *float64                         `json:"value,omitempty"`
	First                       *SketchPoint2                    `json:"first,omitempty"`
	Second                      *SketchPoint2                    `json:"second,omitempty"`
	FirstCapture                *SketchPointCapture              `json:"firstCapture,omitempty"`
	SecondCapture               *SketchPointCapture              `json:"secondCapture,omitempty"`
	FirstReference              *SketchGeometryRef               `json:"firstReference,omitempty"`
	SecondReference             *SketchGeometryRef               `json:"secondReference,omitempty"`
	EntityID                    string                           `json:"entityId,omitempty"`
	Role                        string                           `json:"role,omitempty"`
	SubElement                  string                           `json:"subElement,omitempty"`
	ControlPointIndex           *int                             `json:"controlPointIndex,omitempty"`
	Point                       *SketchPoint2                    `json:"point,omitempty"`
	Suppressed                  *bool                            `json:"suppressed,omitempty"`
	ExternalGeometry            *SketchExternalGeometry          `json:"externalGeometry,omitempty"`
	ExternalID                  string                           `json:"externalId,omitempty"`
	GeometryKey                 string                           `json:"geometryKey,omitempty"`
	TopologyID                  uint64                           `json:"topologyId,omitempty"`
	TopologyKind                string                           `json:"topologyKind,omitempty"`
	SourceVersionID             string                           `json:"sourceVersionId,omitempty"`
	OperationID                 string                           `json:"operationId,omitempty"`
	EntityIDs                   []string                         `json:"entityIds,omitempty"`
	Origin                      *SketchPoint2                    `json:"origin,omitempty"`
	Translation                 *SketchPoint2                    `json:"translation,omitempty"`
	Angle                       float64                          `json:"angle,omitempty"`
	Scale                       *float64                         `json:"scale,omitempty"`
	Copy                        bool                             `json:"copy,omitempty"`
	Axis                        *SketchGeometryRef               `json:"axis,omitempty"`
	ConstraintPolicy            string                           `json:"constraintPolicy,omitempty"`
	DetachConstraintIDs         []string                         `json:"detachConstraintIds,omitempty"`
	Parameters                  []float64                        `json:"parameters,omitempty"`
	MirrorMode                  string                           `json:"mirrorMode,omitempty"`
	PointIndex                  *int                             `json:"pointIndex,omitempty"`
	PointAction                 string                           `json:"pointAction,omitempty"`
	KnotParameter               *float64                         `json:"knotParameter,omitempty"`
	Closed                      *bool                            `json:"closed,omitempty"`
	ControlPointID              string                           `json:"controlPointId,omitempty"`
	ComputedEntities            []SketchEntity                   `json:"computedEntities,omitempty"`
	CurveSourceDigest           string                           `json:"curveSourceDigest,omitempty"`
	Intervals                   []SketchCurveInterval            `json:"intervals,omitempty"`
	BoundaryIDs                 []string                         `json:"boundaryIds,omitempty"`
	HitParameter                *float64                         `json:"hitParameter,omitempty"`
	TrimMode                    string                           `json:"trimMode,omitempty"`
	ChamferFirst                float64                          `json:"chamferFirst,omitempty"`
	ChamferSecond               float64                          `json:"chamferSecond,omitempty"`
	ChamferAngle                float64                          `json:"chamferAngle,omitempty"`
	ChamferMode                 string                           `json:"chamferMode,omitempty"`
	CutConnections              []SketchCurveCutConnection       `json:"cutConnections,omitempty"`
}

type SketchCurveInterval struct {
	Start float64 `json:"start"`
	End   float64 `json:"end"`
}

type SketchCurveCutConnection struct {
	Kind      string            `json:"kind,omitempty"`
	Parameter float64           `json:"parameter"`
	Reference SketchGeometryRef `json:"reference"`
}

type FeatureStageRef struct {
	BodyID    string `json:"bodyId"`
	FeatureID string `json:"featureId"`
}

type FeatureSelection struct {
	LocalValue      *float64                      `json:"localValue,omitempty"`
	EdgeExcluded    bool                          `json:"edgeExcluded,omitempty"`
	SecondaryFillet bool                          `json:"secondaryFillet,omitempty"`
	Selection       modelcore.PersistentSelection `json:"selection"`
	SourceVersionID string                        `json:"sourceVersionId"`
	SourceFeatureID string                        `json:"sourceFeatureId,omitempty"`
}
type LoftGuide struct {
	Curve   GeometricInput `json:"curve"`
	Anchors []string       `json:"anchors,omitempty"`
}
type LoftSection struct {
	Bore                   *geometry.LoftLoopCorrespondence `json:"bore,omitempty"`
	Point                  *PatternPointReference           `json:"point,omitempty"`
	CorrespondenceResolved bool                             `json:"correspondenceResolved,omitempty"`
	MemberSlot             *int                             `json:"memberSlot,omitempty"`
	SketchID               string                           `json:"sketchId"`
	Reversed               bool                             `json:"reversed,omitempty"`
	SeamEntityID           string                           `json:"seamEntityId,omitempty"`
	SeamAngle              float64                          `json:"seamAngle,omitempty"`
}
type SketchProfileInput struct {
	SketchID         string                  `json:"sketchId"`
	ProfileSelection *ProfileRegionSelection `json:"profileSelection,omitempty"`
}

type ProfileRegionSelection struct {
	Mode      string   `json:"mode"` // WHOLE_SKETCH or REGIONS; nil selection preserves legacy whole-sketch input.
	RegionIDs []string `json:"regionIds,omitempty"`
}

type MaterialScope struct {
	Mode    string   `json:"mode"`
	BodyIDs []string `json:"bodyIds,omitempty"`
}

type Feature struct {
	SplitSurface       *GeometricInput             `json:"splitSurface,omitempty"`
	LoftGuides         []LoftGuide                 `json:"loftGuides,omitempty"`
	MaterialScope      *MaterialScope              `json:"materialScope,omitempty"`
	ScopeOwnerID       string                      `json:"scopeOwnerId,omitempty"`
	ScopeSkipped       bool                        `json:"scopeSkipped,omitempty"`
	Appearance         *SurfaceAppearance          `json:"appearance,omitempty"`
	ImportedAppearance *SurfaceAppearance          `json:"importedAppearance,omitempty"`
	GeometricalSetID   string                      `json:"geometricalSetId,omitempty"`
	Geometry           *GeometricFeatureDefinition `json:"geometry,omitempty"`
	Result             *FeatureGeometryResult      `json:"result,omitempty"`

	LoftStart     *LoftBoundaryDefinition `json:"loftStart,omitempty"`
	LoftEnd       *LoftBoundaryDefinition `json:"loftEnd,omitempty"`
	Sweep         *SweepDefinition        `json:"sweep,omitempty"`
	FilletRadius2 float64                 `json:"filletRadius2,omitempty"`
	MergeScope    string                  `json:"mergeScope,omitempty"`
	EdgeScope     string                  `json:"edgeScope,omitempty"`
	SplitOffset   float64                 `json:"splitOffset,omitempty"`

	FilletStations []geometry.FilletStation `json:"filletStations,omitempty"`

	FilletMode         string                  `json:"filletMode,omitempty"`
	ChamferMode        string                  `json:"chamferMode,omitempty"`
	HoleStandard       string                  `json:"holeStandard,omitempty"`
	HoleDirection      *GeometricInput         `json:"holeDirection,omitempty"`
	HoleGroup          *HoleGroup              `json:"holeGroup,omitempty"`
	HolePoints         []PatternPointReference `json:"holePoints,omitempty"`
	DrillTipAngle      float64                 `json:"drillTipAngle,omitempty"`
	DepthConvention    string                  `json:"depthConvention,omitempty"`
	Thread             *HoleThreadDefinition   `json:"thread,omitempty"`
	HoleKind           string                  `json:"holeKind,omitempty"`
	RecessDiameter     float64                 `json:"recessDiameter,omitempty"`
	RecessDepth        float64                 `json:"recessDepth,omitempty"`
	CountersinkAngle   float64                 `json:"countersinkAngle,omitempty"`
	HolePoint          *PatternPointReference  `json:"holePoint,omitempty"`
	Diameter           float64                 `json:"diameter,omitempty"`
	Depth              float64                 `json:"depth,omitempty"`
	TerminationPlaneID string                  `json:"terminationPlaneId,omitempty"`
	ThinWall           *ThinWallDefinition     `json:"thinWall,omitempty"`
	TerminationSurface *FeatureSelection       `json:"terminationSurface,omitempty"`
	ExtrusionVector    *[3]float64             `json:"extrusionVector,omitempty"`
	ExtrusionDraft     *float64                `json:"extrusionDraft,omitempty"`
	OppositePlaneID    string                  `json:"oppositePlaneId,omitempty"`
	OppositePlane      *FeatureSelection       `json:"oppositePlane,omitempty"`
	OppositeSurface    *FeatureSelection       `json:"oppositeSurface,omitempty"`
	ExtrusionDirection *GeometricInput         `json:"extrusionDirection,omitempty"`
	ProfileFace        *FeatureSelection       `json:"profileFace,omitempty"`
	AdditionalProfiles []SketchProfileInput    `json:"additionalProfiles,omitempty"`
	OppositeExtent     string                  `json:"oppositeExtent,omitempty"`
	OppositeOffset     float64                 `json:"oppositeOffset,omitempty"`
	StartOffset        float64                 `json:"startOffset,omitempty"`
	EndOffset          float64                 `json:"endOffset,omitempty"`
	TerminationPlane   *FeatureSelection       `json:"terminationPlane,omitempty"`
	ProfileSelection   *ProfileRegionSelection `json:"profileSelection,omitempty"`
	Pattern            *FeaturePattern         `json:"pattern,omitempty"`
	ProfileMemberSlot  *int                    `json:"profileMemberSlot,omitempty"`
	EvaluationStatus   string                  `json:"evaluationStatus,omitempty"`
	Diagnostic         string                  `json:"diagnostic,omitempty"`
	Sections           []LoftSection           `json:"sections,omitempty"`
	Ruled              bool                    `json:"ruled,omitempty"`
	Selections         []FeatureSelection      `json:"selections,omitempty"`
	NeutralPlane       *FeatureSelection       `json:"neutralPlane,omitempty"`
	SplitKeepSide      string                  `json:"splitKeepSide,omitempty"`
	SplitBodyID        string                  `json:"splitBodyId,omitempty"`
	PatternParentID    string                  `json:"patternParentId,omitempty"`
	PatternMemberSlot  int                     `json:"patternMemberSlot,omitempty"`
	SplitParentID      string                  `json:"splitParentId,omitempty"`
	NeutralPlaneID     string                  `json:"neutralPlaneId,omitempty"`
	Extent             string                  `json:"extent,omitempty"`
	Length2            float64                 `json:"length2,omitempty"`
	Tools              []FeatureStageRef       `json:"tools,omitempty"`
	BooleanResult      *BooleanResultSelection `json:"booleanResult,omitempty"`
	KeepTools          bool                    `json:"keepTools,omitempty"`
	Suppressed         bool                    `json:"suppressed,omitempty"`
	Order              int                     `json:"order"`
	Visible            *bool                   `json:"visible,omitempty"`
	BodyID             string                  `json:"bodyId"`
	ImportDefinitionID string                  `json:"importDefinitionId,omitempty"`
	ID                 string                  `json:"id"`
	Type               string                  `json:"type"`
	Name               string                  `json:"name"`
	Plane              string                  `json:"plane,omitempty"`
	Sketch             *SketchFeature          `json:"sketch,omitempty"`
	Profile            string                  `json:"profile,omitempty"`
	Length             float64                 `json:"length,omitempty"`
	Angle2             float64                 `json:"angle2,omitempty"`
	Angle              float64                 `json:"angle,omitempty"`
	Operation          string                  `json:"operation,omitempty"`
	AxisReference      *GeometricInput         `json:"axisReference,omitempty"`
	AxisEntityID       string                  `json:"axisEntityId,omitempty"`
	Reversed           bool                    `json:"reversed,omitempty"`
	GeometryKey        string                  `json:"geometryKey,omitempty"`
	FileName           string                  `json:"fileName,omitempty"`
	SourceFormat       string                  `json:"sourceFormat,omitempty"`
}

type PartModel struct {
	GeometryDefaultAppearance *SurfaceAppearance              `json:"geometryDefaultAppearance,omitempty"` // explicit document overrides; creation surface defaults remain material-only
	RetiredReferences         []RetiredPartObject             `json:"retiredReferences,omitempty"`
	GeometricalSets           []GeometricalSet                `json:"geometricalSets,omitempty"`
	DatumPoints               []DatumPoint                    `json:"datumPoints,omitempty"`
	Measurements              []Measurement                   `json:"measurements,omitempty"`
	Metadata                  *DocumentMetadata               `json:"metadata,omitempty"`
	DefaultAppearance         *SurfaceAppearance              `json:"defaultAppearance,omitempty"`
	OriginVisible             *bool                           `json:"originVisible,omitempty"`
	Bodies                    []PartBody                      `json:"bodies"`
	ActiveBodyID              string                          `json:"activeBodyId"`
	Units                     string                          `json:"units"`
	DatumPlanes               []DatumPlane                    `json:"datumPlanes"`
	AxisSystems               []AxisSystem                    `json:"axisSystems"`
	DatumAxes                 []DatumAxis                     `json:"datumAxes"`
	Features                  []Feature                       `json:"features"`
	Parameters                []modelcore.ParameterDefinition `json:"parameters,omitempty"`
	Publications              []Publication                   `json:"publications,omitempty"`
	ContextInputs             []ContextInput                  `json:"contextInputs,omitempty"`
	ContextReferences         []ContextReference              `json:"contextReferences,omitempty"`
}

type ContextInputTarget struct {
	Kind     string `json:"kind"` // PARAMETER | DATUM | SKETCH_EXTERNAL_GEOMETRY | FEATURE_INPUT
	TargetID string `json:"targetId"`
}

// ContextInput is a reusable, source-independent input port owned by a Part.
// The Product that instantiates the Part owns the source occurrence wiring.
type ContextInputDefault struct {
	ParameterSource *modelcore.ValueSource          `json:"parameterSource,omitempty"`
	Plane           *DatumPlane                     `json:"plane,omitempty"`
	Axis            *DatumAxis                      `json:"axis,omitempty"`
	External        *SketchExternalGeometrySnapshot `json:"external,omitempty"`
}

type ContextInput struct {
	Default  *ContextInputDefault `json:"default,omitempty"`
	ID       string               `json:"id"`
	Name     string               `json:"name"`
	Type     string               `json:"type"`
	Required bool                 `json:"required,omitempty"`
	Target   ContextInputTarget   `json:"target"`
	Contract PublicationContract  `json:"contract"`
}

type PublicationRef struct {
	// Empty scope denotes an occurrence interface, also used by ContextBinding.
	// LOCAL is owned by the constraint's Product candidate, never its mutable Head.
	Scope                    string                         `json:"scope,omitempty"`
	OwnerPath                *InstancePath                  `json:"ownerPath,omitempty"`
	PublicationID            string                         `json:"publicationId"`
	ExpectedType             string                         `json:"expectedType"`
	CompatibilityVersion     string                         `json:"compatibilityVersion"`
	PersistentSelection      *modelcore.PersistentSelection `json:"persistentSelection,omitempty"`
	SelectionSourceVersionID string                         `json:"selectionSourceVersionId,omitempty"`
}

type ProductPublicationTarget struct {
	Element       *PublicationTarget `json:"element,omitempty"`
	ParameterID   string             `json:"parameterId,omitempty"`
	InstancePath  InstancePath       `json:"instancePath"`
	PublicationID string             `json:"publicationId"`
}

type ProductPublication struct {
	ID                   string                   `json:"id"`
	Name                 string                   `json:"name"`
	Type                 string                   `json:"type"`
	SemanticPurpose      string                   `json:"semanticPurpose,omitempty"`
	CompatibilityVersion string                   `json:"compatibilityVersion"`
	Target               ProductPublicationTarget `json:"target"`
	Contract             PublicationContract      `json:"contract"`
	Resolution           PublicationResolution    `json:"resolution"`
}

type ContextBindingResolutionSnapshot struct {
	RootProductRevisionID string `json:"rootProductRevisionId"`
	SourceRevisionID      string `json:"sourceRevisionId"`
	OwningRevisionID      string `json:"owningRevisionId"`
	ContractDigest        string `json:"contractDigest"`
	SourceDigest          string `json:"sourceDigest"`
	Status                string `json:"status"`
}

// ContextBinding assigns a Product occurrence input from either a source
// publication or a self-contained local value. It never mutates the shared Part.
// ContextInputLocalValue is self-contained in the receiving Part coordinates.
// Finite analytic curves carry their exact parameter interval, never a BREP locator.
type ContextInputLocalValue struct {
	Type           string              `json:"type"`
	Value          *modelcore.Quantity `json:"value,omitempty"`
	GeometryKind   string              `json:"geometryKind,omitempty"`
	Origin         [3]float64          `json:"origin,omitempty"`
	Direction      [3]float64          `json:"direction,omitempty"`
	XDirection     [3]float64          `json:"xDirection,omitempty"`
	Radius         float64             `json:"radius,omitempty"`
	ParameterStart *float64            `json:"parameterStart,omitempty"`
	ParameterEnd   *float64            `json:"parameterEnd,omitempty"`
}

type ContextBinding struct {
	Local              *ContextInputLocalValue          `json:"local,omitempty"`
	ID                 string                           `json:"id"`
	Name               string                           `json:"name"`
	OwningInstancePath InstancePath                     `json:"owningInstancePath"`
	ContextInputID     string                           `json:"contextInputId"`
	SourceInstancePath InstancePath                     `json:"sourceInstancePath"`
	Publication        PublicationRef                   `json:"publication"`
	ReferenceMode      string                           `json:"referenceMode"`
	Transform          InstancePose                     `json:"transform"`
	Resolution         PublicationResolution            `json:"resolution"`
	Accepted           ContextBindingResolutionSnapshot `json:"accepted"`
}

type ContextReference struct {
	ID                        string                `json:"id"`
	Name                      string                `json:"name"`
	OwningWorkspace           string                `json:"owningWorkspace"`
	SourceDocumentID          string                `json:"sourceDocumentId"`
	ReferenceMode             string                `json:"referenceMode"`
	RootProductDocumentID     string                `json:"rootProductDocumentId,omitempty"`
	RootProductRevisionID     string                `json:"rootProductRevisionId,omitempty"`
	RootProductSnapshotDigest string                `json:"rootProductSnapshotDigest,omitempty"`
	SourceInstancePath        *InstancePath         `json:"sourceInstancePath,omitempty"`
	OwningInstancePath        *InstancePath         `json:"owningInstancePath,omitempty"`
	ContextVariantID          string                `json:"contextVariantId,omitempty"`
	Publication               PublicationRef        `json:"publication"`
	Transform                 InstancePose          `json:"transform"`
	ResolvedRevisionID        string                `json:"resolvedRevisionId"`
	Resolution                PublicationResolution `json:"resolution"`
	LocalTargetID             string                `json:"localTargetId,omitempty"`
}

type ImportedOccurrenceName struct {
	Source   string `json:"source"`
	Assigned string `json:"assigned"`
}

type ProductInstance struct {
	Health *DocumentHealth `json:"health,omitempty"`
	GraphicProperties
	ImportedVisible      *bool                   `json:"importedVisible,omitempty"`
	Color                string                  `json:"color,omitempty"`
	ImportedName         *ImportedOccurrenceName `json:"importedName,omitempty"`
	ID                   string                  `json:"id"`
	Name                 string                  `json:"name"`
	ReferencedDocumentID string                  `json:"documentId"`
	ReferencedVersionID  string                  `json:"versionId"`
	Translation          [3]float64              `json:"translation"`
	Rotation             [4]float64              `json:"rotation,omitempty"`
	ReferenceMode        string                  `json:"referenceMode,omitempty"`
	ResolvedVersionID    string                  `json:"resolvedVersionId,omitempty"`
	HeadChanged          bool                    `json:"headChanged,omitempty"`
}

type InstancePose struct {
	Translation [3]float64 `json:"translation"`
	Rotation    [4]float64 `json:"rotation"`
}

type AssemblyGeometryRef struct {
	CapturedFrame         *AssemblyCapturedFrame         `json:"capturedFrame,omitempty"`
	CapturedDirection     *[3]float64                    `json:"capturedDirection,omitempty"`
	DerivedRole           string                         `json:"derivedRole,omitempty"`
	InstancePath          *InstancePath                  `json:"instancePath,omitempty"`
	InstanceID            string                         `json:"instanceId"`
	Kind                  string                         `json:"kind"`
	GeometryID            string                         `json:"geometryId,omitempty"`
	Axis                  string                         `json:"axis,omitempty"`
	PersistentSelection   *modelcore.PersistentSelection `json:"persistentSelection,omitempty"`
	SourceVersionID       string                         `json:"sourceVersionId,omitempty"`
	Resolution            *ResolutionSnapshot            `json:"resolution,omitempty"`
	GeometryKey           string                         `json:"geometryKey,omitempty"` // transient pick evidence
	TopologyID            uint64                         `json:"topologyId,omitempty"`  // transient pick evidence
	PublicationRef        *PublicationRef                `json:"publicationRef,omitempty"`
	PublicationResolution *PublicationResolution         `json:"publicationResolution,omitempty"`
}

// A constraint-owned, source-scoped body-local datum. This does not create a
// Part feature or depend on a live mechanism when copied into a Product.
type AssemblyCapturedFrame struct {
	ID         string       `json:"id"`
	Policy     string       `json:"policy"`
	LengthUnit string       `json:"lengthUnit"`
	Frame      InstancePose `json:"frame"`
}

type ResolutionSnapshot struct {
	SourceVersionID string                        `json:"sourceVersionId"`
	TargetVersionID string                        `json:"targetVersionId"`
	ManifestDigest  string                        `json:"manifestDigest"`
	PolicyDigest    string                        `json:"policyDigest"`
	Result          modelcore.SelectionResolution `json:"result"`
}

type AssemblyConstraint struct {
	RelationRole                string                                       `json:"relationRole,omitempty"`
	Visible                     *bool                                        `json:"visible,omitempty"`
	EvaluationFailure           *AssemblyEvaluationFailure                   `json:"evaluationFailure,omitempty"`
	DefinitionVersion           int                                          `json:"definitionVersion,omitempty"`
	Family                      string                                       `json:"family,omitempty"` // six public families; Kind is numeric mapping
	Subtype                     string                                       `json:"subtype,omitempty"`
	Name                        string                                       `json:"name,omitempty"`
	ContactKind                 string                                       `json:"contactKind,omitempty"`
	ContactSide                 string                                       `json:"contactSide,omitempty"`
	ContactBranch               int32                                        `json:"contactBranch,omitempty"`
	GroupMembers                []AssemblyGroupMember                        `json:"groupMembers,omitempty"`
	GroupRelations              []AssemblyGroupRelation                      `json:"groupRelations,omitempty"`
	GroupCaptureDigest          string                                       `json:"groupCaptureDigest,omitempty"`
	GroupCapturePending         bool                                         `json:"groupCapturePending,omitempty"`
	QuantityParameter           *modelcore.ParameterDefinition               `json:"quantityParameter,omitempty"`
	FixMode                     string                                       `json:"fixMode,omitempty"`
	AngleRelation               string                                       `json:"angleRelation,omitempty"`
	MeasuredValue               *float64                                     `json:"measuredValue,omitempty"`
	Suppressed                  bool                                         `json:"suppressed,omitempty"`
	ID                          string                                       `json:"id"`
	ConnectionID                string                                       `json:"connectionId,omitempty"`
	Kind                        string                                       `json:"kind"`
	Mode                        string                                       `json:"mode,omitempty"`
	First                       AssemblyGeometryRef                          `json:"first"`
	Second                      *AssemblyGeometryRef                         `json:"second,omitempty"`
	Value                       float64                                      `json:"value,omitempty"`
	DirectionRelation           string                                       `json:"directionRelation,omitempty"`
	DistanceRelation            string                                       `json:"distanceRelation,omitempty"`
	AngleAxis                   *AssemblyGeometryRef                         `json:"angleAxis,omitempty"`
	ReverseAngleAxis            bool                                         `json:"reverseAngleAxis,omitempty"`
	SpatialAngleBranchDirection *[3]float64                                  `json:"spatialAngleBranchDirection,omitempty"`
	AngleReferenceDirection     *[3]float64                                  `json:"angleReferenceDirection,omitempty"`
	FixedPose                   *InstancePose                                `json:"fixedPose,omitempty"`
	EvaluationStatus            modelcore.AssemblyConstraintEvaluationStatus `json:"evaluationStatus"`
	EvaluationSummary           string                                       `json:"evaluationSummary,omitempty"`
}

type AssemblyGroupMember struct {
	InstanceID   string        `json:"instanceId,omitempty"`
	InstancePath *InstancePath `json:"instancePath,omitempty"`
	GroupID      string        `json:"groupId,omitempty"`
}

type ProductModel struct {
	Parameters             []modelcore.ParameterDefinition `json:"parameters,omitempty"`
	Measurements           []Measurement                   `json:"measurements,omitempty"`
	Metadata               *DocumentMetadata               `json:"metadata,omitempty"`
	DefaultAppearance      *SurfaceAppearance              `json:"defaultAppearance,omitempty"`
	AppearanceOverrides    []OccurrenceAppearance          `json:"appearanceOverrides,omitempty"`
	ConstraintNameCounters map[string]int                  `json:"constraintNameCounters,omitempty"`
	SpatialAnalyses        []SpatialAnalysis               `json:"spatialAnalyses,omitempty"`
	Kinematics             KinematicsDefinitions           `json:"kinematics,omitzero"`
	Instances              []ProductInstance               `json:"instances"`
	VisibilityOverrides    []OccurrenceVisibility          `json:"visibilityOverrides,omitempty"`
	Constraints            []AssemblyConstraint            `json:"constraints,omitempty"`
	Publications           []ProductPublication            `json:"publications,omitempty"`
	ContextBindings        []ContextBinding                `json:"contextBindings,omitempty"`
}

type OccurrenceVisibility struct {
	InstancePath InstancePath `json:"instancePath"`
	EntityKind   string       `json:"entityKind"`
	EntityID     string       `json:"entityId"`
	Mode         string       `json:"mode"` // SHOW | HIDE; INHERIT removes the override
}

type ReferenceUpdate struct {
	ConsumerKind        string `json:"consumerKind"`
	ConsumerID          string `json:"consumerId"`
	SourceDocumentID    string `json:"sourceDocumentId"`
	AcceptedRevisionID  string `json:"acceptedRevisionId"`
	CandidateRevisionID string `json:"candidateRevisionId,omitempty"`
	Status              string `json:"status"`
	DiagnosticCode      string `json:"diagnosticCode,omitempty"`
	Diagnostic          string `json:"diagnostic,omitempty"`
}

type ContextVariantSnapshot struct {
	HoleStandards            map[string]float64               `json:"holeStandards,omitempty"`
	ReplicationSources       map[string]ReplicationSource     `json:"replicationSources,omitempty"`
	SketchDerivedEntities    map[string][]SketchEntity        `json:"sketchDerivedEntities,omitempty"`
	SketchAnalyses           map[string]SketchProfileAnalysis `json:"sketchAnalyses,omitempty"`
	Part                     *PartModel                       `json:"part,omitempty"`
	VariantKey               string                           `json:"variantKey"`
	OwningInstancePath       InstancePath                     `json:"owningInstancePath"`
	BaseDocumentID           string                           `json:"baseDocumentId"`
	BaseRevisionID           string                           `json:"baseRevisionId"`
	BindingIDs               []string                         `json:"bindingIds"`
	BindingDigest            string                           `json:"bindingDigest"`
	EvaluationManifestDigest string                           `json:"evaluationManifestDigest,omitempty"`
	Bodies                   []PartBody                       `json:"bodies"`
	Publications             []Publication                    `json:"publications,omitempty"`
	Status                   string                           `json:"status"`
	DiagnosticCode           string                           `json:"diagnosticCode,omitempty"`
	Diagnostic               string                           `json:"diagnostic,omitempty"`
}

type ProductUpdatePlanEntry struct {
	ReferenceMode           string `json:"referenceMode,omitempty"`
	SourceProductDocumentID string `json:"sourceProductDocumentId,omitempty"`
	SourceProductRevisionID string `json:"sourceProductRevisionId,omitempty"`
	SourceUpdatePlanDigest  string `json:"sourceUpdatePlanDigest,omitempty"`
	Kind                    string `json:"kind"`
	BindingID               string `json:"bindingId"`
	Name                    string `json:"name"`
	SourceDisplayPath       string `json:"sourceDisplayPath"`
	OwningDisplayPath       string `json:"owningDisplayPath"`
	AcceptedRevisionID      string `json:"acceptedRevisionId"`
	CandidateRevisionID     string `json:"candidateRevisionId,omitempty"`
	Connection              string `json:"connection"`
	Currency                string `json:"currency"`
	Evaluation              string `json:"evaluation"`
	DiagnosticCode          string `json:"diagnosticCode,omitempty"`
	Diagnostic              string `json:"diagnostic,omitempty"`
}

type ProductUpdatePlan struct {
	ParameterUpdates      []ParameterUpdateNode    `json:"parameterUpdates,omitempty"`
	RootProductDocumentID string                   `json:"rootProductDocumentId"`
	RootProductRevisionID string                   `json:"rootProductRevisionId"`
	Digest                string                   `json:"digest"`
	CanAccept             bool                     `json:"canAccept"`
	HasUpdates            bool                     `json:"hasUpdates"`
	Entries               []ProductUpdatePlanEntry `json:"entries"`
	ContextVariants       []ContextVariantSnapshot `json:"contextVariants"`
	AffectedConstraintIDs []string                 `json:"affectedConstraintIds,omitempty"`
}

// InstancePath is the stable occurrence identity from an opened root Product
// to one referenced document. Names are presentation only; identity is the
// ordered owner/InstanceId chain.
type InstancePathSegment struct {
	OwnerDocumentID      string `json:"ownerDocumentId"`
	OwnerVersionID       string `json:"ownerVersionId"`
	InstanceID           string `json:"instanceId"`
	InstanceName         string `json:"instanceName"`
	ReferencedDocumentID string `json:"referencedDocumentId"`
	ResolvedVersionID    string `json:"resolvedVersionId"`
}

type InstancePath struct {
	RootDocumentID string                `json:"rootDocumentId"`
	Segments       []InstancePathSegment `json:"segments"`
	Canonical      string                `json:"canonical"`
	Display        string                `json:"display"`
}

func appendInstancePath(path InstancePath, segment InstancePathSegment) InstancePath {
	segments := append(append([]InstancePathSegment{}, path.Segments...), segment)
	ids, names := make([]string, 0, len(segments)), make([]string, 0, len(segments))
	for _, item := range segments {
		ids = append(ids, item.InstanceID)
		names = append(names, item.InstanceName)
	}
	path.Segments = segments
	path.Canonical = strings.Join(ids, "/")
	path.Display = strings.Join(names, "/")
	return path
}

func nextInstanceName(model ProductModel, referenceName string) string {
	base := strings.TrimSpace(referenceName)
	if base == "" {
		base = "Component"
	}
	used := make(map[string]bool, len(model.Instances))
	for _, instance := range model.Instances {
		used[strings.ToLower(strings.TrimSpace(instance.Name))] = true
	}
	for ordinal := 1; ; ordinal++ {
		candidate := fmt.Sprintf("%s.%d", base, ordinal)
		if !used[strings.ToLower(candidate)] {
			return candidate
		}
	}
}

// Instance names are ReferenceName.N; an existing instance's display name is
// never the base for another instance's ordinal.
func instanceReferenceName(instanceName string) string {
	index := strings.LastIndexByte(instanceName, '.')
	if index > 0 && index < len(instanceName)-1 {
		if _, err := strconv.Atoi(instanceName[index+1:]); err == nil {
			return instanceName[:index]
		}
	}
	return instanceName
}

func applyInstancePath(nodes []DocumentStructureNode, path *InstancePath) {
	for index := range nodes {
		if path != nil && nodes[index].InstancePath == nil {
			copy := *path
			nodes[index].InstancePath = &copy
		}
		applyInstancePath(nodes[index].Children, path)
	}
}

type DocumentSummary struct {
	Health        *DocumentHealth `json:"health,omitempty"`
	ID            string          `json:"id"`
	Name          string          `json:"name"`
	Description   string          `json:"description"`
	Type          string          `json:"type"`
	VersionID     string          `json:"versionId"`
	CanUndo       bool            `json:"canUndo"`
	CanRedo       bool            `json:"canRedo"`
	CreatedAt     string          `json:"createdAt"`
	LastUpdated   string          `json:"lastUpdated"`
	DeletedAt     *string         `json:"deletedAt,omitempty"`
	FolderID      *string         `json:"folderId,omitempty"`
	LastOpenedAt  *string         `json:"lastOpenedAt,omitempty"`
	CopiedFromID  *string         `json:"copiedFromDocumentId,omitempty"`
	WorkspaceName string          `json:"workspaceName"`
	Permission    string          `json:"permission"`
}

type DocumentListOptions struct {
	Scope, Query, Type, FolderID, Sort, ActorID string
	Recent, AllFolders, Shared                  bool
	Limit, Offset                               int
	OmitHistory                                 bool
}

type DocumentPage struct {
	Documents []DocumentSummary `json:"documents"`
	Total     int               `json:"total"`
	Limit     int               `json:"limit"`
	Offset    int               `json:"offset"`
}

type FolderSummary struct {
	ID            string  `json:"id"`
	ParentID      *string `json:"parentId,omitempty"`
	Name          string  `json:"name"`
	Description   string  `json:"description"`
	DocumentCount int     `json:"documentCount"`
	TrashCount    int     `json:"trashCount"`
	ChildCount    int     `json:"childCount"`
	CreatedAt     string  `json:"createdAt"`
	UpdatedAt     string  `json:"updatedAt"`
	DeletedAt     *string `json:"deletedAt,omitempty"`
	Permission    string  `json:"permission"`
}

type CreateFolderRequest struct {
	Name        string  `json:"name"`
	Description string  `json:"description,omitempty"`
	ParentID    *string `json:"parentId,omitempty"`
	ActorID     string  `json:"-"`
}

type UpdateFolderRequest struct {
	Name        string `json:"name"`
	Description string `json:"description,omitempty"`
}

type MoveDocumentRequest struct {
	FolderID *string `json:"folderId"`
}

type CopyDocumentRequest struct {
	RequestID string  `json:"requestId"`
	Name      string  `json:"name"`
	FolderID  *string `json:"folderId,omitempty"`
	ActorID   string  `json:"-"`
}

type ResolvedInstance struct {
	OccurrenceColor string             `json:"-"`
	Appearance      ResolvedAppearance `json:"appearance,omitempty"`
	BodyID          string             `json:"bodyId"`
	BodyVisible     bool               `json:"bodyVisible"`
	OwnedSketchIDs  []string           `json:"ownedSketchIds,omitempty"`
	ID              string             `json:"id"`
	Name            string             `json:"name"`
	DocumentID      string             `json:"documentId"`
	GeometryKey     string             `json:"geometryKey"`
	Translation     [3]float64         `json:"translation"`
	Rotation        [4]float64         `json:"rotation"`
	OccurrencePath  string             `json:"occurrencePath"`
	InstancePath    InstancePath       `json:"instancePath"`
	BodyTreeNodeID  string             `json:"bodyTreeNodeId"`
}

// DocumentStructureNode is the UI-independent specification tree contract.
// IDs are path-stable within one DocumentView while EntityID preserves the
// domain object identity used by commands and selection.
type StructureEntityRef struct {
	DocumentID string `json:"documentId"`
	EntityKind string `json:"entityKind"`
	EntityID   string `json:"entityId"`
}

type StructureOccurrenceRef struct {
	RootDocumentID string       `json:"rootDocumentId"`
	InstancePath   InstancePath `json:"instancePath"`
}

type StructureSnapshotScope struct {
	RevisionID        string `json:"revisionId"`
	ContextVariantKey string `json:"contextVariantKey,omitempty"`
	GeometryKey       string `json:"geometryKey,omitempty"`
}

type DocumentStructureNode struct {
	Health             *DocumentHealth         `json:"health,omitempty"`
	RelationRole       string                  `json:"relationRole,omitempty"`
	MechanismID        string                  `json:"mechanismId,omitempty"`
	ParameterAlias     string                  `json:"parameterAlias,omitempty"`
	InputEntityID      string                  `json:"inputEntityId,omitempty"`
	InputRole          string                  `json:"inputRole,omitempty"`
	InputOrder         int                     `json:"inputOrder,omitempty"`
	PatternID          string                  `json:"patternId,omitempty"`
	PatternMemberSlot  *int                    `json:"patternMemberSlot,omitempty"`
	Consumed           bool                    `json:"consumed,omitempty"`
	ID                 string                  `json:"id"`
	Kind               string                  `json:"kind"`
	Subject            *StructureEntityRef     `json:"subject,omitempty"`
	Occurrence         *StructureOccurrenceRef `json:"occurrence,omitempty"`
	Snapshot           *StructureSnapshotScope `json:"snapshot,omitempty"`
	PresentationRole   string                  `json:"presentationRole,omitempty"`
	OwnerDocumentID    string                  `json:"ownerDocumentId,omitempty"`
	BodyID             string                  `json:"bodyId,omitempty"`
	LocalVisible       *bool                   `json:"localVisible,omitempty"`
	VisibilityMode     string                  `json:"visibilityMode,omitempty"`
	ChildrenState      string                  `json:"childrenState,omitempty"`
	ConnectionStatus   string                  `json:"connectionStatus,omitempty"`
	CurrencyStatus     string                  `json:"currencyStatus,omitempty"`
	EvaluationStatus   string                  `json:"evaluationStatus,omitempty"`
	ResolutionStatus   string                  `json:"resolutionStatus,omitempty"`
	ContextVariantKey  string                  `json:"contextVariantKey,omitempty"`
	SourceDocumentID   string                  `json:"sourceDocumentId,omitempty"`
	SourceRevisionID   string                  `json:"sourceRevisionId,omitempty"`
	SourceDisplayPath  string                  `json:"sourceDisplayPath,omitempty"`
	Name               string                  `json:"name"`
	ReferenceName      string                  `json:"referenceName,omitempty"`
	InstanceName       string                  `json:"instanceName,omitempty"`
	EntityID           string                  `json:"entityId,omitempty"`
	DocumentID         string                  `json:"documentId,omitempty"`
	DocumentType       string                  `json:"documentType,omitempty"`
	VersionID          string                  `json:"versionId,omitempty"`
	Plane              string                  `json:"plane,omitempty"`
	Axis               string                  `json:"axis,omitempty"`
	GeometryKey        string                  `json:"geometryKey,omitempty"`
	TopologyID         uint64                  `json:"topologyId,omitempty"`
	ReferenceMode      string                  `json:"referenceMode,omitempty"`
	InstancePath       *InstancePath           `json:"instancePath,omitempty"`
	OwnerEntityID      string                  `json:"ownerEntityId,omitempty"`
	EntityType         string                  `json:"entityType,omitempty"`
	Operation          string                  `json:"operation,omitempty"`
	Role               string                  `json:"role,omitempty"`
	Suppressed         bool                    `json:"suppressed,omitempty"`
	Diagnostic         string                  `json:"diagnostic,omitempty"`
	Capabilities       []string                `json:"capabilities,omitempty"`
	DefinitionDigest   string                  `json:"definitionDigest,omitempty"`
	Publication        *Publication            `json:"publication,omitempty"`
	ProductPublication *ProductPublication     `json:"productPublication,omitempty"`
	ContextInput       *ContextInput           `json:"contextInput,omitempty"`
	ContextBinding     *ContextBinding         `json:"contextBinding,omitempty"`
	Children           []DocumentStructureNode `json:"children,omitempty"`
}

type DocumentView struct {
	DrawingFrames           map[string]DrawingFrame          `json:"drawingFrames,omitempty"`
	Drawing                 *DrawingBook                     `json:"drawing,omitempty"`
	SketchVisualization     *VisualizationManifest           `json:"sketchVisualization,omitempty"`
	FeatureOrderDigest      string                           `json:"featureOrderDigest,omitempty"`
	CommandPreview          *CommandPreview                  `json:"commandPreview,omitempty"`
	BodyAppearances         map[string]ResolvedAppearance    `json:"bodyAppearances,omitempty"`
	ResultAppearances       map[string]ResolvedAppearance    `json:"resultAppearances,omitempty"`
	ObjectAppearances       map[string]ResolvedAppearance    `json:"objectAppearances,omitempty"`
	HoleStandards           map[string]float64               `json:"holeStandards,omitempty"`
	ReplicationSources      map[string]ReplicationSource     `json:"replicationSources,omitempty"`
	SketchDerivedEntities   map[string][]SketchEntity        `json:"sketchDerivedEntities,omitempty"`
	Document                DocumentSummary                  `json:"document"`
	DatumPlanes             []DatumPlane                     `json:"datumPlanes,omitempty"`
	AxisSystems             []AxisSystem                     `json:"axisSystems,omitempty"`
	DatumAxes               []DatumAxis                      `json:"datumAxes,omitempty"`
	Part                    *PartModel                       `json:"part,omitempty"`
	SketchAnalyses          map[string]SketchProfileAnalysis `json:"sketchAnalyses,omitempty"`
	Product                 *ProductModel                    `json:"product,omitempty"`
	Artifact                *Artifact                        `json:"artifact,omitempty"`
	Artifacts               map[string]Artifact              `json:"artifacts,omitempty"`
	ResolvedInstances       []ResolvedInstance               `json:"resolvedInstances,omitempty"`
	ConstraintDisplayScopes []ConstraintDisplayScope         `json:"constraintDisplayScopes,omitempty"`
	ReferenceDisplayScopes  []ReferenceDisplayScope          `json:"referenceDisplayScopes,omitempty"`
	StructureTree           *DocumentStructureNode           `json:"structureTree,omitempty"`
	ReferenceUpdates        []ReferenceUpdate                `json:"referenceUpdates,omitempty"`
	FollowedDocumentIDs     []string                         `json:"followedDocumentIds,omitempty"`
	FollowedProductIDs      []string                         `json:"followedProductIds,omitempty"`
	DesignSession           *ProductDesignSession            `json:"designSession,omitempty"`
	ContextVariants         []ContextVariantSnapshot         `json:"contextVariants,omitempty"`
}

// Read-only occurrence projection from accepted immutable Product revisions.
// No topology, mesh or new persistent constraint model is carried here.
type ConstraintDisplayScope struct {
	DocumentID   string               `json:"documentId"`
	VersionID    string               `json:"versionId"`
	InstancePath InstancePath         `json:"instancePath"`
	TreeNodeID   string               `json:"treeNodeId"`
	Constraints  []AssemblyConstraint `json:"constraints"`
}

type ProductDesignSession struct {
	RootProductDocumentID string        `json:"rootProductDocumentId"`
	RootProductRevisionID string        `json:"rootProductRevisionId"`
	RootSnapshotDigest    string        `json:"rootSnapshotDigest"`
	ActiveInstancePath    *InstancePath `json:"activeInstancePath,omitempty"`
	ActiveDocumentID      string        `json:"activeDocumentId"`
	ActiveRevisionID      string        `json:"activeRevisionId"`
	ContextCatalogDigest  string        `json:"contextCatalogDigest"`
}

type ContextCatalogPublication struct {
	InstancePath InstancePath `json:"instancePath"`
	DocumentID   string       `json:"documentId"`
	RevisionID   string       `json:"revisionId"`
	Publication  Publication  `json:"publication"`
	DisplayPath  string       `json:"displayPath"`
	Selectable   bool         `json:"selectable"`
	Diagnostic   string       `json:"diagnostic,omitempty"`
}

type ContextCatalog struct {
	RootProductDocumentID string                      `json:"rootProductDocumentId"`
	RootProductRevisionID string                      `json:"rootProductRevisionId"`
	ActiveInstancePath    *InstancePath               `json:"activeInstancePath,omitempty"`
	ExpectedType          string                      `json:"expectedType,omitempty"`
	Digest                string                      `json:"digest"`
	Publications          []ContextCatalogPublication `json:"publications"`
}

type CreateDocumentRequest struct {
	MountPartID       string        `json:"mountPartId,omitempty"`
	DefaultAppearance *SurfaceStyle `json:"defaultAppearance,omitempty"`
	RequestID         string        `json:"requestId"`
	Name              string        `json:"name"`
	Type              string        `json:"type"`
	Description       string        `json:"description,omitempty"`
	FolderID          *string       `json:"folderId,omitempty"`
	ActorID           string        `json:"-"`

	hideDefaultReferences bool
}

// CreatePartComponentRequest models the Product-scoped "new Part" action.
// A nil TargetProductInstancePath addresses the root Product. A non-empty path
// addresses a nested Product occurrence inside that immutable root snapshot.
type CreatePartComponentRequest struct {
	DefaultAppearance         *SurfaceStyle `json:"defaultAppearance,omitempty"`
	RequestID                 string        `json:"requestId"`
	Name                      string        `json:"name,omitempty"`
	Description               string        `json:"description,omitempty"`
	PlacementMode             string        `json:"placementMode,omitempty"`
	TargetProductInstancePath *InstancePath `json:"targetProductInstancePath,omitempty"`
	ActorID                   string        `json:"-"`
}

type UpdateDocumentRequest struct {
	ActorID     string `json:"-"`
	VersionID   string `json:"versionId"`
	RequestID   string `json:"requestId"`
	Name        string `json:"name"`
	Description string `json:"description,omitempty"`
}

type DeleteNodeTarget struct {
	TargetKind    string `json:"targetKind"`
	TargetID      string `json:"targetId"`
	OwnerEntityID string `json:"ownerEntityId,omitempty"`
}

type CommandRequest struct {
	DrawingUpdate              *DrawingUpdate               `json:"drawingUpdate,omitempty"`
	Drawing                    *DrawingBook                 `json:"drawing,omitempty"`
	SweepPath                  *CurveChainReference         `json:"sweepPath,omitempty"`
	PlaneReplacement           *PlaneReplacement            `json:"planeReplacement,omitempty"`
	MaterialScope              *MaterialScope               `json:"materialScope,omitempty"`
	SketchPlacement            *SketchPlacement             `json:"sketchPlacement,omitempty"`
	AnalyzeSketchPreview       bool                         `json:"analyzeSketchPreview,omitempty"`
	SketchOwnerKind            string                       `json:"sketchOwnerKind,omitempty"`
	GeometricalSetID           string                       `json:"geometricalSetId,omitempty"`
	ReferenceConstruction      *ReferenceConstruction       `json:"referenceConstruction,omitempty"`
	SourceVersionID            string                       `json:"sourceVersionId,omitempty"`
	Measurement                *Measurement                 `json:"measurement,omitempty"`
	MeasurementID              string                       `json:"measurementId,omitempty"`
	FeatureIDs                 []string                     `json:"featureIds,omitempty"`
	ExpectedFeatureDigests     map[string]string            `json:"expectedFeatureDigests,omitempty"`
	ExpectedFeatureOrderDigest string                       `json:"expectedFeatureOrderDigest,omitempty"`
	ConnectInputPoint          bool                         `json:"connectInputPoint,omitempty"`
	ReplacementVersionID       string                       `json:"replacementVersionId,omitempty"`
	AfterFeatureID             string                       `json:"afterFeatureId,omitempty"`
	AnchorFeatureID            string                       `json:"anchorFeatureId,omitempty"`
	Placement                  string                       `json:"placement,omitempty"`
	TerminationPlaneID         string                       `json:"terminationPlaneId,omitempty"`
	ThinWall                   *ThinWallDefinition          `json:"thinWall,omitempty"`
	TerminationSurface         *FeatureSelection            `json:"terminationSurface,omitempty"`
	ExtrusionVector            *[3]float64                  `json:"extrusionVector,omitempty"`
	ExtrusionDraft             *float64                     `json:"extrusionDraft,omitempty"`
	OppositePlaneID            string                       `json:"oppositePlaneId,omitempty"`
	OppositePlane              *FeatureSelection            `json:"oppositePlane,omitempty"`
	OppositeSurface            *FeatureSelection            `json:"oppositeSurface,omitempty"`
	ExtrusionDirection         *GeometricInput              `json:"extrusionDirection,omitempty"`
	ProfileFace                *FeatureSelection            `json:"profileFace,omitempty"`
	AdditionalProfiles         []SketchProfileInput         `json:"additionalProfiles,omitempty"`
	OppositeExtent             string                       `json:"oppositeExtent,omitempty"`
	OppositeOffset             float64                      `json:"oppositeOffset,omitempty"`
	StartOffset                float64                      `json:"startOffset,omitempty"`
	EndOffset                  float64                      `json:"endOffset,omitempty"`
	TerminationPlane           *FeatureSelection            `json:"terminationPlane,omitempty"`
	ExpectedHead               *CommandBaseline             `json:"expectedHead,omitempty"`
	Properties                 *PropertyUpdateRequest       `json:"properties,omitempty"`
	Color                      string                       `json:"color,omitempty"`
	MechanismApplication       *MechanismApplicationRequest `json:"mechanismApplication,omitempty"`
	MotionApply                *MotionApplyRequest          `json:"motionApply,omitempty"`
	SpatialAnalysis            *SpatialAnalysis             `json:"spatialAnalysis,omitempty"`
	SpatialAnalysisIDs         []string                     `json:"spatialAnalysisIds,omitempty"`
	Kinematics                 *KinematicsDefinitions       `json:"kinematics,omitempty"`
	DatumDefinition            *DatumTransform              `json:"datumDefinition,omitempty"`
	DatumAngleExpression       string                       `json:"datumAngleExpression,omitempty"`
	DatumDistanceExpression    string                       `json:"datumDistanceExpression,omitempty"`
	ValidatedUpdatePlanDigest  string                       `json:"-"`
	AcceptedSourceRevisions    map[string]string            `json:"-"`
	ExpectedUpdateRevision     string                       `json:"-"`
	ProfileSelection           *ProfileRegionSelection      `json:"profileSelection,omitempty"`
	ProfileMemberSlot          *int                         `json:"profileMemberSlot,omitempty"`
	Extent                     string                       `json:"extent,omitempty"`
	Length2                    float64                      `json:"length2,omitempty"`
	ParameterExpressions       map[string]string            `json:"parameterExpressions,omitempty"`
	Feature                    *Feature                     `json:"feature,omitempty"`
	Tools                      []FeatureStageRef            `json:"tools,omitempty"`
	BooleanResult              *BooleanResultSelection      `json:"booleanResult,omitempty"`
	KeepTools                  bool                         `json:"keepTools,omitempty"`
	SessionID                  string                       `json:"sessionId,omitempty"`
	InteractionTarget          *geometry.AssemblyDragTarget `json:"interactionTarget,omitempty"`
	BodyID                     string                       `json:"bodyId,omitempty"`
	Visible                    bool                         `json:"visible,omitempty"`
	VisibilityMode             string                       `json:"visibilityMode,omitempty"`
	importInstances            []ProductInstance
	ImportGraphDigest          string                `json:"importGraphDigest,omitempty"`
	ImportSource               *ImportSource         `json:"-"`
	FixMode                    string                `json:"fixMode,omitempty"`
	FixedPose                  *InstancePose         `json:"fixedPose,omitempty"`
	AngleRelation              string                `json:"angleRelation,omitempty"`
	ConstraintIDs              []string              `json:"constraintIds,omitempty"`
	Suppressed                 *bool                 `json:"suppressed,omitempty"`
	ConstraintMode             *string               `json:"constraintMode,omitempty"`
	RequestID                  string                `json:"requestId"`
	InteractionID              string                `json:"interactionId,omitempty"`
	PreviewSequence            uint64                `json:"previewSequence,omitempty"`
	PreviewID                  string                `json:"previewId,omitempty"`
	Type                       string                `json:"type"`
	Plane                      string                `json:"plane,omitempty"`
	DatumPlaneID               string                `json:"datumPlaneId,omitempty"`
	TopologyID                 uint64                `json:"topologyId,omitempty"`
	SketchID                   string                `json:"sketchId,omitempty"`
	Operations                 []SketchOperation     `json:"operations,omitempty"`
	Length                     float64               `json:"length,omitempty"`
	Angle2                     float64               `json:"angle2,omitempty"`
	Angle                      float64               `json:"angle,omitempty"`
	Generator                  string                `json:"generator,omitempty"`
	Operation                  string                `json:"operation,omitempty"`
	AxisReference              *GeometricInput       `json:"axisReference,omitempty"`
	AxisEntityID               string                `json:"axisEntityId,omitempty"`
	Reversed                   bool                  `json:"reversed,omitempty"`
	Origin                     [3]float64            `json:"origin,omitempty"`
	Normal                     [3]float64            `json:"normal,omitempty"`
	UDirection                 [3]float64            `json:"uDirection,omitempty"`
	Direction                  [3]float64            `json:"direction,omitempty"`
	ReferencedDocumentID       string                `json:"referencedDocumentId,omitempty"`
	PinnedInstanceIDs          []string              `json:"pinnedInstanceIds,omitempty"`
	ReferencedDocumentIDs      []string              `json:"referencedDocumentIds,omitempty"`
	PatternAxis                string                `json:"patternAxis,omitempty"`
	PatternCount               int                   `json:"patternCount,omitempty"`
	PatternSpacing             float64               `json:"patternSpacing,omitempty"`
	PatternReversed            bool                  `json:"patternReversed,omitempty"`
	Name                       string                `json:"name,omitempty"`
	InstanceID                 string                `json:"instanceId,omitempty"`
	TargetKind                 string                `json:"targetKind,omitempty"`
	TargetID                   string                `json:"targetId,omitempty"`
	OwnerEntityID              string                `json:"ownerEntityId,omitempty"`
	Targets                    []DeleteNodeTarget    `json:"targets,omitempty"`
	DeleteOptions              DeleteOptions         `json:"deleteOptions,omitempty"`
	DeletePlanDigest           string                `json:"deletePlanDigest,omitempty"`
	Translation                [3]float64            `json:"translation,omitempty"`
	Rotation                   [4]float64            `json:"rotation,omitempty"`
	ConstraintKind             string                `json:"constraintKind,omitempty"`
	ConstraintFamily           string                `json:"constraintFamily,omitempty"`
	ConstraintSubtype          string                `json:"constraintSubtype,omitempty"`
	ContactKind                string                `json:"contactKind,omitempty"`
	ContactSide                string                `json:"contactSide,omitempty"`
	ContactBranch              *int32                `json:"contactBranch,omitempty"`
	GroupMembers               []AssemblyGroupMember `json:"groupMembers,omitempty"`
	QuantityExpression         *string               `json:"quantityExpression,omitempty"`
	QuantityKey                string                `json:"quantityKey,omitempty"`
	FirstAssemblyRef           *AssemblyGeometryRef  `json:"firstAssemblyRef,omitempty"`
	SecondAssemblyRef          *AssemblyGeometryRef  `json:"secondAssemblyRef,omitempty"`
	DirectionRelation          string                `json:"directionRelation,omitempty"`
	DistanceRelation           string                `json:"distanceRelation,omitempty"`
	OffsetExpression           *string               `json:"offsetExpression,omitempty"`
	OffsetKey                  string                `json:"offsetKey,omitempty"`
	AngleAxis                  *AssemblyGeometryRef  `json:"angleAxis,omitempty"`
	ReverseAngleAxis           *bool                 `json:"reverseAngleAxis,omitempty"`
	AngleReferenceDirection    *[3]float64           `json:"angleReferenceDirection,omitempty"`
	ReferenceMode              string                `json:"referenceMode,omitempty"`
	GeometryKey                string                `json:"geometryKey,omitempty"`
	FileName                   string                `json:"fileName,omitempty"`
	SourceFormat               string                `json:"sourceFormat,omitempty"`
	VersionID                  string                `json:"versionId,omitempty"`
	ParameterID                string                `json:"parameterId,omitempty"`
	ExpectedFeatureDigest      string                `json:"expectedFeatureDigest,omitempty"`
	LengthExpression           string                `json:"lengthExpression,omitempty"`
	Expression                 string                `json:"expression,omitempty"`
	Value                      float64               `json:"value,omitempty"`
	Unit                       string                `json:"unit,omitempty"`
	PublicationID              string                `json:"publicationId,omitempty"`
	PublicationType            string                `json:"publicationType,omitempty"`
	SemanticPurpose            string                `json:"semanticPurpose,omitempty"`
	CompatibilityVersion       string                `json:"compatibilityVersion,omitempty"`
	Axis                       string                `json:"axis,omitempty"`
	SourceDocumentID           string                `json:"sourceDocumentId,omitempty"`
	ContextReferenceID         string                `json:"contextReferenceId,omitempty"`
	ContextBindingID           string                `json:"contextBindingId,omitempty"`
	ContextVariantID           string                `json:"contextVariantId,omitempty"`
	UpdatePlanDigest           string                `json:"updatePlanDigest,omitempty"`
	RootProductRevisionID      string                `json:"rootProductRevisionId,omitempty"`
	RootProductDocumentID      string                `json:"rootProductDocumentId,omitempty"`
	InstancePath               *InstancePath         `json:"instancePath,omitempty"`
	OwningInstancePath         *InstancePath         `json:"owningInstancePath,omitempty"`
	SourceInstancePath         *InstancePath         `json:"sourceInstancePath,omitempty"`
	ContextInput               *ContextInput         `json:"contextInput,omitempty"`
	ContextInputID             string                `json:"contextInputId,omitempty"`
	Required                   bool                  `json:"required,omitempty"`
	ActorID                    string                `json:"-"`
}

// CommandPreview is a non-persistent evaluation of the same typed command
// used by ApplyCommand. The base revision lets clients reject a response that
// arrived after the workspace head changed.
type FeaturePreviewIssue struct {
	FeatureID  string `json:"featureId"`
	Name       string `json:"name"`
	Diagnostic string `json:"diagnostic"`
}

type LoftPreviewSeam struct {
	EntityID string  `json:"entityId"`
	Angle    float64 `json:"angle"` // degrees, as in LoftSection
}

type CommandPreview struct {
	DrawingIssues        []DrawingIssue                       `json:"drawingIssues,omitempty"`
	DrawingDigest        string                               `json:"drawingDigest,omitempty"`
	Drawing              *DrawingBook                         `json:"drawing,omitempty"`
	LoftSeams            [][]LoftPreviewSeam                  `json:"loftSeams,omitempty"`
	ResolvedMembers      []string                             `json:"resolvedMembers,omitempty"`
	MemberChanges        []SolidMemberChange                  `json:"memberChanges,omitempty"`
	SuppressionIssues    []SuppressionIssue                   `json:"suppressionIssues,omitempty"`
	ReplacementView      *DocumentView                        `json:"replacementView,omitempty"`
	RepairRequired       []FeaturePreviewIssue                `json:"repairRequired,omitempty"`
	PropertyAppearances  []PropertyAppearanceProjection       `json:"propertyAppearances,omitempty"`
	ExpiresAt            string                               `json:"expiresAt,omitempty"`
	Runtime              *EvaluationRuntime                   `json:"runtime,omitempty"`
	ReferenceGeometry    *ReferenceGeometry                   `json:"referenceGeometry,omitempty"`
	ParameterCandidates  []modelcore.ParameterDefinition      `json:"parameterCandidates,omitempty"`
	LoftSections         []LoftSection                        `json:"loftSections,omitempty"`
	LoftConnections      [][][3]float64                       `json:"loftConnections,omitempty"`
	SketchCandidates     []SketchCandidatePreview             `json:"sketchCandidates,omitempty"`
	EvaluationOutcome    string                               `json:"evaluationOutcome,omitempty"`
	EvaluationFailure    *AssemblyEvaluationFailure           `json:"evaluationFailure,omitempty"`
	AssemblySolverBuild  string                               `json:"assemblySolverBuild,omitempty"`
	AssemblyComponents   []geometry.AssemblyComponentDof      `json:"assemblyComponents,omitempty"`
	PreviewID            string                               `json:"previewId"`
	BaseVersionID        string                               `json:"baseVersionId"`
	BaseSequence         uint64                               `json:"baseSequence"`
	ModelHash            string                               `json:"modelHash"`
	Artifact             *Artifact                            `json:"artifact,omitempty"`
	ResultBodyID         string                               `json:"resultBodyId,omitempty"`
	OutputArtifacts      []*Artifact                          `json:"outputArtifacts,omitempty"`
	SplitResultArtifact  *Artifact                            `json:"splitResultArtifact,omitempty"`
	PreviewFeatureID     string                               `json:"previewFeatureId,omitempty"`
	ResultBodyName       string                               `json:"resultBodyName,omitempty"`
	BodyAssignment       string                               `json:"bodyAssignment,omitempty"`
	ConstraintLimited    bool                                 `json:"constraintLimited,omitempty"`
	ConstraintEvaluation *AssemblyConstraintPreviewEvaluation `json:"constraintEvaluation,omitempty"`
	InstancePoses        []struct {
		InstanceID  string     `json:"instanceId"`
		Translation [3]float64 `json:"translation"`
		Rotation    [4]float64 `json:"rotation"`
	} `json:"instancePoses,omitempty"`
}

// SketchCandidatePreview is the solved production candidate of a read-only
// EDIT_SKETCH preview, scoped by the enclosing head revision and sequence.
type SketchCandidatePreview struct {
	Visualization *VisualizationManifest `json:"visualization,omitempty"`
	Profile       *SketchProfileAnalysis `json:"profile,omitempty"`
	FeatureID     string                 `json:"featureId"`
	Entities      []SketchEntity         `json:"entities"`
	Solve         SketchSolveState       `json:"solve"`
}

type AssemblyEvaluationFailure struct {
	DiagnosticID string `json:"diagnosticId,omitempty"`
	Code         string `json:"code"`
	Phase        string `json:"phase"`
	Retryable    bool   `json:"retryable"`
}

type AssemblySupportPreviewEvaluation struct {
	Status         modelcore.SupportingElementStatus `json:"status"`
	DiagnosticCode string                            `json:"diagnosticCode,omitempty"`
	Diagnostic     string                            `json:"diagnostic,omitempty"`
}

type AssemblyConstraintPreviewEvaluation struct {
	Failure      *AssemblyEvaluationFailure                   `json:"failure,omitempty"`
	ConstraintID string                                       `json:"constraintId"`
	Status       modelcore.AssemblyConstraintEvaluationStatus `json:"status"`
	Summary      string                                       `json:"summary,omitempty"`
	First        AssemblySupportPreviewEvaluation             `json:"first"`
	Second       *AssemblySupportPreviewEvaluation            `json:"second,omitempty"`
}

type HistoryEntry struct {
	Position    int    `json:"position"`
	VersionID   string `json:"versionId"`
	Sequence    int    `json:"sequence"`
	CommandType string `json:"commandType"`
	CreatedAt   string `json:"createdAt"`
	IsHead      bool   `json:"isHead"`
	VersionName string `json:"versionName,omitempty"`
}

type CreateVersionRequest struct {
	RequestID   string `json:"requestId"`
	Name        string `json:"name"`
	Description string `json:"description,omitempty"`
}

type CreateWorkspaceRequest struct {
	Name       string `json:"name"`
	RevisionID string `json:"revisionId"`
}

type WorkspaceSummary struct {
	ID             string `json:"id"`
	Name           string `json:"name"`
	HeadRevisionID string `json:"headRevisionId"`
	HeadSequence   uint64 `json:"headSequence"`
	BaseRevisionID string `json:"baseRevisionId"`
}

// Extensible roles: BREP, VISUAL, NAMING, and future LOD/material/PMI outputs.
type Representation struct {
	URL           string `json:"url,omitempty"`
	ObjectID      string `json:"objectId"`
	Digest        string `json:"digest"`
	SchemaVersion int    `json:"schemaVersion"`
	Size          int64  `json:"size"`
	ContentType   string `json:"contentType"`
}
