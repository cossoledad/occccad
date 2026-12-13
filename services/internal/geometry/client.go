package geometry

import (
	"context"
	"fmt"
	"strings"
	"sync"
	"time"

	workerv1 "github.com/occccad/occccad/gen/worker/v1"
	"github.com/occccad/occccad/internal/geometryrpc"
	"github.com/occccad/occccad/internal/modelcore"
	perf "github.com/occccad/occccad/internal/performance"
	"go.opentelemetry.io/contrib/instrumentation/google.golang.org/grpc/otelgrpc"
	"google.golang.org/grpc"
	"google.golang.org/grpc/credentials/insecure"
	"google.golang.org/grpc/metadata"
)

type Client struct {
	connection *grpc.ClientConn
	worker     workerv1.GeometryWorkerClient
	workers    sync.Map
}

type RectangularPad struct {
	OriginX, OriginY, Width, Height, Length float64
	Plane                                   string
}

type ProfileCurve struct {
	EntityID, Kind                     string
	Reversed                           bool
	Start, End, Center                 [2]float64
	Radius, StartAngle, EndAngle       float64
	MajorRadius, MinorRadius, Rotation float64
	ControlPoints                      [][2]float64
	Degree                             uint32
	Closed                             bool
	Mode                               string
	Poles                              [][2]float64
	Knots                              []float64
	Multiplicities                     []uint32
	Weights                            []float64
	Periodic                           bool
	ParameterStart, ParameterEnd       float64
}
type ProfileLoop struct {
	ID     string
	Curves []ProfileCurve
}
type ProfileFrame struct{ Origin, Normal, U [3]float64 }
type ProfileRegion struct {
	SourceFrame *ProfileFrame
	ID          string
	Outer       ProfileLoop
	Holes       []ProfileLoop
}
type BodyToolInput struct {
	BRep, Naming      ArtifactReference
	BodyID, FeatureID string
}
type LoftLoopCorrespondence struct {
	LoopID       string  `json:"loopId"`
	SeamEntityID string  `json:"seamEntityId"`
	SeamAngle    float64 `json:"seamAngle,omitempty"`
	Reversed     bool    `json:"reversed,omitempty"`
}
type LoftSeamChoice struct {
	EntityID string
	Angle    float64 // radians
}
type LoftSection struct {
	GuideAnchors               []string         `json:"guideAnchors,omitempty"`
	SeamChoices                []LoftSeamChoice `json:"-"`
	Bore                       *LoftLoopCorrespondence
	BoundaryPoints             [][3]float64
	CorrespondenceResolved     bool
	PointID                    string
	Point                      [3]float64
	SketchID, SeamEntityID     string
	Region                     ProfileRegion
	Origin, Normal, UDirection [3]float64
	Reversed                   bool
	SeamAngle                  float64
}
type PatternSource struct{ FeatureID, SourceKind, StartFeatureID string }
type ProfileOrigin struct {
	DerivedID string
	Sources   []modelcore.SemanticTopologyRef
}
type SweepPath struct {
	AlignProfile                              bool
	ExactPath                                 *workerv1.GeometryFeatureInput
	SketchID, ChainID                         string
	Curves                                    []ProfileCurve
	PlaneOrigin, PlaneNormal, PlaneUDirection [3]float64
	Closed                                    bool
	FrameMode, CornerMode                     string
}

type HolePosition struct {
	ProfileFeatureID           string
	Region                     ProfileRegion
	Origin, Normal, UDirection [3]float64
}

type LoftBoundary struct {
	Condition string
	Direction [3]float64
	Reversed  bool
	Magnitude float64
	Supports  []modelcore.SemanticTopologyRef
}

type LocalValue struct {
	Selection modelcore.SemanticTopologyRef
	Value     float64
}
type FilletStation struct {
	Position float64 `json:"position"`
	Radius   float64 `json:"radius"`
}
type ProfilePad struct {
	LocalValues                                         []LocalValue
	FilletStations                                      []FilletStation
	Rib                                                 bool
	ChamferMode                                         string
	SplitSurface                                        *workerv1.GeometryFeatureInput
	LoftGuides                                          []*workerv1.LoftGuide
	GeometryGenerator                                   *workerv1.GeometryFeatureSpec
	LoftStart, LoftEnd                                  *LoftBoundary
	HolePositions                                       []HolePosition
	DrillTipAngle                                       float64
	DepthConvention                                     string
	HoleKind                                            string
	RecessDiameter, RecessDepth, CountersinkAngle       float64
	BooleanResult                                       *modelcore.BooleanResultSelection
	AdditionalPatternSources                            []PatternSource
	TerminationOrigin, TerminationNormal                [3]float64
	StartOffset, EndOffset                              float64
	ExtrusionDirection, OppositeOrigin, OppositeNormal  [3]float64
	ExtrusionDraft, OppositeOffset                      float64
	OppositeExtent                                      string
	TerminationSurface, OppositeSurface, ProfileFace    *modelcore.SemanticTopologyRef
	ProfileOrigins                                      []ProfileOrigin
	SweepPath                                           *SweepPath
	PatternPath                                         *workerv1.GeometryFeatureInput
	PatternPathCount                                    uint32
	PatternResultMode                                   string
	PatternSourceFeatureID, PatternSourceKind           string
	PatternStartFeatureID                               string
	PatternPlacements                                   []PatternPlacement
	Sections                                            []LoftSection
	Ruled                                               bool
	BoundedEdgeSet                                      bool
	SecondaryFilletEdges                                []modelcore.SemanticTopologyRef
	Selections                                          []modelcore.SemanticTopologyRef
	DraftPullDirection                                  [3]float64
	NeutralOrigin, NeutralNormal                        [3]float64
	Extent                                              string
	Length2                                             float64
	Tools                                               []BodyToolInput
	FeatureID, BodyID, InputFeatureID, ProfileFeatureID string
	Regions                                             []ProfileRegion
	Length, RevolveAngle                                float64
	AxisStart, AxisEnd                                  [2]float64
	PlaneOrigin, PlaneNormal, PlaneUDirection           [3]float64
	Plane, BodyOperation, Generator                     string
	Reversed                                            bool
}

type PatternPlacement struct {
	Slot   uint32
	Matrix [12]float64
}

func topologyNamingPolicyProto() *workerv1.TopologyNamingPolicy {
	return &workerv1.TopologyNamingPolicy{
		SchemaVersion:           modelcore.TopologyNamingSchemaVersion,
		PolicyId:                modelcore.TopologyNamingPolicyID,
		EvaluatorVersion:        modelcore.TopologyNamingEvaluator,
		LinearToleranceMeters:   modelcore.TopologyNamingLinearToleranceMeters,
		AngularToleranceRadians: modelcore.TopologyNamingAngularToleranceRadians,
		PolicyDigest:            modelcore.TopologyNamingPolicyDigest,
	}
}

func profilePadsProto(pads []ProfilePad) []*workerv1.ProfilePadSpec {
	result := make([]*workerv1.ProfilePadSpec, 0, len(pads))
	for _, pad := range pads {
		value := &workerv1.ProfilePadSpec{SplitSurface: pad.SplitSurface, LoftGuides: pad.LoftGuides, GeometryGenerator: pad.GeometryGenerator, FeatureId: pad.FeatureID, BodyId: pad.BodyID,
			InputFeatureId: pad.InputFeatureID, ProfileFeatureId: pad.ProfileFeatureID,
			PadLength: pad.Length, Units: "mm", Plane: pad.Plane,
			HoleKind: pad.HoleKind, RecessDiameter: pad.RecessDiameter, RecessDepth: pad.RecessDepth, CountersinkAngle: pad.CountersinkAngle,
			BodyOperation: pad.BodyOperation, Generator: pad.Generator, Rib: pad.Rib, ChamferMode: pad.ChamferMode, RevolveAngle: pad.RevolveAngle,
			AxisStart: &workerv1.Vec2{X: pad.AxisStart[0], Y: pad.AxisStart[1]},
			AxisEnd:   &workerv1.Vec2{X: pad.AxisEnd[0], Y: pad.AxisEnd[1]}, Reversed: pad.Reversed}
		if pad.BooleanResult != nil && pad.BooleanResult.Mode == "EXPLICIT" {
			value.ExplicitBooleanRegions = true
			for _, ref := range pad.BooleanResult.Regions {
				value.BooleanRegions = append(value.BooleanRegions, BooleanRegionRefProto(ref))
			}
		}
		value.PatternSourceFeatureId, value.PatternSourceKind = pad.PatternSourceFeatureID, pad.PatternSourceKind
		value.PatternStartFeatureId = pad.PatternStartFeatureID
		value.PatternPath, value.PatternPathCount = pad.PatternPath, pad.PatternPathCount
		value.PatternResultMode = pad.PatternResultMode
		for _, seed := range pad.AdditionalPatternSources {
			value.AdditionalPatternSources = append(value.AdditionalPatternSources, &workerv1.PatternSource{FeatureId: seed.FeatureID, SourceKind: seed.SourceKind, StartFeatureId: seed.StartFeatureID})
		}
		for _, placement := range pad.PatternPlacements {
			value.PatternPlacements = append(value.PatternPlacements, &workerv1.PatternPlacement{Slot: placement.Slot, Matrix: append([]float64(nil), placement.Matrix[:]...)})
		}
		for _, tool := range pad.Tools {
			value.Tools = append(value.Tools, &workerv1.BodyToolInput{Brep: artifactProto(tool.BRep), Naming: artifactProto(tool.Naming), BodyId: tool.BodyID, FeatureId: tool.FeatureID})
		}
		value.BoundedEdgeSet = pad.BoundedEdgeSet
		for _, local := range pad.LocalValues {
			ref := local.Selection
			value.LocalValues = append(value.LocalValues, &workerv1.ProfilePadSpec_LocalValue{Selection: &workerv1.SemanticTopologyRef{FeatureId: ref.FeatureID, OutputSlot: ref.OutputSlot, SourceIds: ref.SourceIDs}, Value: local.Value})
		}
		for _, station := range pad.FilletStations {
			value.FilletStations = append(value.FilletStations, &workerv1.ProfilePadSpec_FilletStation{Position: station.Position, Radius: station.Radius})
		}
		for _, ref := range pad.SecondaryFilletEdges {
			value.SecondaryFilletEdges = append(value.SecondaryFilletEdges, &workerv1.SemanticTopologyRef{FeatureId: ref.FeatureID, OutputSlot: ref.OutputSlot, SourceIds: ref.SourceIDs})
		}
		for _, ref := range pad.Selections {
			value.Selections = append(value.Selections, &workerv1.SemanticTopologyRef{FeatureId: ref.FeatureID, OutputSlot: ref.OutputSlot, SourceIds: ref.SourceIDs})
		}
		if p := pad.SweepPath; p != nil {
			value.SweepPath = &workerv1.SweepPathSpec{ExactPath: p.ExactPath, SketchId: p.SketchID, ChainId: p.ChainID, Closed: p.Closed, FrameMode: p.FrameMode, CornerMode: p.CornerMode, AlignProfile: p.AlignProfile, PlaneOrigin: &workerv1.Vec3{X: p.PlaneOrigin[0], Y: p.PlaneOrigin[1], Z: p.PlaneOrigin[2]}, PlaneNormal: &workerv1.Vec3{X: p.PlaneNormal[0], Y: p.PlaneNormal[1], Z: p.PlaneNormal[2]}, PlaneUDirection: &workerv1.Vec3{X: p.PlaneUDirection[0], Y: p.PlaneUDirection[1], Z: p.PlaneUDirection[2]}}
			for _, c := range p.Curves {
				value.SweepPath.Curves = append(value.SweepPath.Curves, profileCurveProto(c))
			}
		}
		value.TerminationOrigin = &workerv1.Vec3{X: pad.TerminationOrigin[0], Y: pad.TerminationOrigin[1], Z: pad.TerminationOrigin[2]}
		value.StartOffset, value.EndOffset = pad.StartOffset, pad.EndOffset
		vector3 := func(v [3]float64) *workerv1.Vec3 { return &workerv1.Vec3{X: v[0], Y: v[1], Z: v[2]} }
		if pad.ExtrusionDirection != [3]float64{} {
			value.ExtrusionDirection = vector3(pad.ExtrusionDirection)
		}
		value.ExtrusionDraft = pad.ExtrusionDraft
		if pad.OppositeExtent != "" {
			value.OppositeExtent = pad.OppositeExtent
			value.OppositeOrigin = vector3(pad.OppositeOrigin)
			value.OppositeNormal = vector3(pad.OppositeNormal)
			value.OppositeOffset = pad.OppositeOffset
		}
		for _, origin := range pad.ProfileOrigins {
			p := &workerv1.ProfileOrigin{DerivedId: origin.DerivedID}
			for _, ref := range origin.Sources {
				p.Sources = append(p.Sources, &workerv1.SemanticTopologyRef{FeatureId: ref.FeatureID, OutputSlot: ref.OutputSlot, SourceIds: ref.SourceIDs})
			}
			value.ProfileOrigins = append(value.ProfileOrigins, p)
		}
		if ref := pad.OppositeSurface; ref != nil {
			value.OppositeSurface = &workerv1.SemanticTopologyRef{FeatureId: ref.FeatureID, OutputSlot: ref.OutputSlot, SourceIds: ref.SourceIDs}
		}
		if ref := pad.ProfileFace; ref != nil {
			value.ProfileFace = &workerv1.SemanticTopologyRef{FeatureId: ref.FeatureID, OutputSlot: ref.OutputSlot, SourceIds: ref.SourceIDs}
		}
		if ref := pad.TerminationSurface; ref != nil {
			value.TerminationSurface = &workerv1.SemanticTopologyRef{FeatureId: ref.FeatureID, OutputSlot: ref.OutputSlot, SourceIds: ref.SourceIDs}
		}
		value.TerminationNormal = &workerv1.Vec3{X: pad.TerminationNormal[0], Y: pad.TerminationNormal[1], Z: pad.TerminationNormal[2]}
		value.NeutralOrigin = &workerv1.Vec3{X: pad.NeutralOrigin[0], Y: pad.NeutralOrigin[1], Z: pad.NeutralOrigin[2]}
		if pad.DraftPullDirection != [3]float64{} {
			value.DraftPullDirection = &workerv1.Vec3{X: pad.DraftPullDirection[0], Y: pad.DraftPullDirection[1], Z: pad.DraftPullDirection[2]}
		}
		value.NeutralNormal = &workerv1.Vec3{X: pad.NeutralNormal[0], Y: pad.NeutralNormal[1], Z: pad.NeutralNormal[2]}
		value.Extent, value.SecondLength = pad.Extent, pad.Length2
		value.PlaneOrigin = &workerv1.Vec3{X: pad.PlaneOrigin[0], Y: pad.PlaneOrigin[1], Z: pad.PlaneOrigin[2]}
		value.PlaneNormal = &workerv1.Vec3{X: pad.PlaneNormal[0], Y: pad.PlaneNormal[1], Z: pad.PlaneNormal[2]}
		value.PlaneUDirection = &workerv1.Vec3{X: pad.PlaneUDirection[0], Y: pad.PlaneUDirection[1], Z: pad.PlaneUDirection[2]}
		loopProto := func(loop ProfileLoop) *workerv1.ProfileLoop {
			output := &workerv1.ProfileLoop{Id: loop.ID}
			for _, curve := range loop.Curves {
				item := profileCurveProto(curve)
				output.Curves = append(output.Curves, item)
			}
			return output
		}
		for _, region := range pad.Regions {
			item := &workerv1.ProfileRegion{Id: region.ID, Outer: loopProto(region.Outer)}
			if f := region.SourceFrame; f != nil {
				item.SourceFrame = &workerv1.SketchProjectionFrame{Origin: vector3(f.Origin), Normal: vector3(f.Normal), XDirection: vector3(f.U)}
			}
			for _, hole := range region.Holes {
				item.Holes = append(item.Holes, loopProto(hole))
			}
			value.Regions = append(value.Regions, item)
		}
		boundaryProto := func(b *LoftBoundary) *workerv1.LoftBoundarySpec {
			if b == nil {
				return nil
			}
			out := &workerv1.LoftBoundarySpec{Condition: b.Condition, Magnitude: b.Magnitude, Reversed: b.Reversed, Direction: &workerv1.Vec3{X: b.Direction[0], Y: b.Direction[1], Z: b.Direction[2]}}
			for _, r := range b.Supports {
				out.Supports = append(out.Supports, &workerv1.SemanticTopologyRef{FeatureId: r.FeatureID, OutputSlot: r.OutputSlot, SourceIds: r.SourceIDs})
			}
			return out
		}
		value.LoftStart = boundaryProto(pad.LoftStart)
		value.LoftEnd = boundaryProto(pad.LoftEnd)
		value.DrillTipAngle = pad.DrillTipAngle
		value.DepthConvention = pad.DepthConvention
		for _, p := range pad.HolePositions {
			region := profilePadsProto([]ProfilePad{{Regions: []ProfileRegion{p.Region}}})[0].Regions[0]
			value.HolePositions = append(value.HolePositions, &workerv1.HolePositionSpec{ProfileFeatureId: p.ProfileFeatureID, Region: region, Origin: &workerv1.Vec3{X: p.Origin[0], Y: p.Origin[1], Z: p.Origin[2]}, Normal: &workerv1.Vec3{X: p.Normal[0], Y: p.Normal[1], Z: p.Normal[2]}, UDirection: &workerv1.Vec3{X: p.UDirection[0], Y: p.UDirection[1], Z: p.UDirection[2]}})
		}
		value.Ruled = pad.Ruled
		for _, section := range pad.Sections {
			region := profilePadsProto([]ProfilePad{{Regions: []ProfileRegion{section.Region}}})[0].Regions[0]
			var bore *workerv1.LoftLoopCorrespondence
			if b := section.Bore; b != nil {
				bore = &workerv1.LoftLoopCorrespondence{LoopId: b.LoopID, SeamEntityId: b.SeamEntityID, SeamAngle: b.SeamAngle, Reversed: b.Reversed}
			}
			value.Sections = append(value.Sections, &workerv1.LoftSectionSpec{Bore: bore, SketchId: section.SketchID, Region: region, Origin: &workerv1.Vec3{X: section.Origin[0], Y: section.Origin[1], Z: section.Origin[2]}, Normal: &workerv1.Vec3{X: section.Normal[0], Y: section.Normal[1], Z: section.Normal[2]}, UDirection: &workerv1.Vec3{X: section.UDirection[0], Y: section.UDirection[1], Z: section.UDirection[2]}, Reversed: section.Reversed, SeamEntityId: section.SeamEntityID, SeamAngle: section.SeamAngle, CorrespondenceResolved: section.CorrespondenceResolved, PointId: section.PointID, Point: &workerv1.Vec3{X: section.Point[0], Y: section.Point[1], Z: section.Point[2]}})
		}
		result = append(result, value)
	}
	return result
}

type ArtifactReference struct {
	Backend, ObjectKey, SHA256, ContentType string
	Size                                    int64
}

// ExchangeGraph is an ephemeral worker contract, not persisted business state.
type ExchangeGraph = workerv1.ExchangeGraph

func artifactProto(value ArtifactReference) *workerv1.ArtifactReference {
	return &workerv1.ArtifactReference{Backend: value.Backend, ObjectKey: value.ObjectKey,
		Sha256: value.SHA256, SizeBytes: uint64(value.Size), ContentType: value.ContentType}
}

type SketchPoint struct {
	ID   string
	X, Y float64
	Role string
}
type SketchLine struct {
	ID                         string
	StartX, StartY, EndX, EndY float64
	Role                       string
}
type SketchCircle struct {
	ID, Role                 string
	CenterX, CenterY, Radius float64
}
type SketchArc struct {
	ID, Role                                       string
	CenterX, CenterY, Radius, StartAngle, EndAngle float64
}
type SketchEllipse struct {
	ID, Role                                             string
	CenterX, CenterY, MajorRadius, MinorRadius, Rotation float64
}
type SketchEllipticalArc struct {
	ID, Role                                                                   string
	CenterX, CenterY, MajorRadius, MinorRadius, Rotation, StartAngle, EndAngle float64
}
type SketchSpline struct {
	ID, Role                     string
	ControlPoints                [][2]float64
	Degree                       uint32
	Closed                       bool
	Mode                         string
	Poles                        [][2]float64
	Knots                        []float64
	Multiplicities               []uint32
	Weights                      []float64
	Periodic                     bool
	ParameterStart, ParameterEnd float64
}
type SketchReference struct {
	Target, EntityID, SubElement string
	ControlPointIndex            *int
}
type SketchConstraint struct {
	SelfMirrorMode string
	ID, Kind       string
	References     []SketchReference
	FixedX, FixedY float64
	Value          float64
	Unit           string
	Internal       bool
}
type SketchDragTarget struct {
	Reference SketchReference
	X, Y      float64
}
type SketchModel struct {
	DragTargets    []SketchDragTarget
	Points         []SketchPoint
	Lines          []SketchLine
	Circles        []SketchCircle
	Arcs           []SketchArc
	Splines        []SketchSpline
	Ellipses       []SketchEllipse
	EllipticalArcs []SketchEllipticalArc
	Constraints    []SketchConstraint
}

type ExternalProjectionFrame struct {
	Origin, XDirection, Normal [3]float64
}

type ExternalProjectionSource struct {
	SourceKind                                                          string
	RadiusMM, MinorRadiusMM                                             *float64
	XDirection                                                          [3]float64
	GeometryID, GeometryKey, TopologyType, GeometryType, EvidenceDigest string
	LocalID                                                             uint64
	MeasureSI                                                           *float64
	ParameterStart, ParameterEnd                                        *float64
	Origin, Direction                                                   [3]float64
}

type ProjectedExternalGeometry struct {
	MajorRadius, MinorRadius, Rotation, StartAngle, EndAngle float64
	Status, DiagnosticCode, Diagnostic, SourceDigest, Kind   string
	Point, Start, End, Center                                [2]float64
	Radius                                                   float64
}
type SketchSolveStatus string

const (
	SketchSolveFullyConstrained SketchSolveStatus = "FULLY_CONSTRAINED"
	SketchSolveUnderConstrained SketchSolveStatus = "UNDER_CONSTRAINED"
	SketchSolveConflicting      SketchSolveStatus = "CONFLICTING"
	SketchSolveRedundant        SketchSolveStatus = "REDUNDANT"
	SketchSolveInvalid          SketchSolveStatus = "INVALID"
	SketchSolveFailed           SketchSolveStatus = "FAILED"
)

// sketchSolveStatus is the sole adapter from the current worker protocol to
// the platform vocabulary. Solver-specific names and codes must not escape it.
func sketchSolveStatus(status string) SketchSolveStatus {
	switch status {
	case "SOLVED", "FULLY_CONSTRAINED":
		return SketchSolveFullyConstrained
	case "UNDER_CONSTRAINED":
		return SketchSolveUnderConstrained
	case "CONFLICTING":
		return SketchSolveConflicting
	case "REDUNDANT":
		return SketchSolveRedundant
	case "INVALID_MODEL", "INVALID":
		return SketchSolveInvalid
	default:
		return SketchSolveFailed
	}
}

type SketchSolve struct {
	Model                                            SketchModel
	Status                                           SketchSolveStatus
	DegreesOfFreedom                                 int
	Diagnostic                                       string
	ConflictingConstraintIDs, RedundantConstraintIDs []string
}

type AssemblyPose struct {
	Translation [3]float64 `json:"translation"`
	Rotation    [4]float64 `json:"rotation"`
}

type AssemblyBody struct {
	ID           string
	Pose         AssemblyPose
	InitialGuess *AssemblyPose
}

type AssemblyGeometry struct {
	ID, BodyID, Kind             string
	Origin, Direction            [3]float64
	Radius                       float64
	HalfAngle                    float64
	ConeLeaf, MaterialSide       int32
	Rotation                     [4]float64
	XDirection                   [3]float64
	ParameterStart, ParameterEnd *float64
	LengthUnit                   string
}

type AssemblyConstraint struct {
	AngleReferenceBodyID                string `json:"AngleReferenceBodyID,omitempty"`
	AngleReferenceGeometryID            string `json:"AngleReferenceGeometryID,omitempty"`
	ReverseAngleReference               bool   `json:"ReverseAngleReference,omitempty"`
	GroupID                             string `json:"groupId,omitempty"`
	ContactKind, ContactSide            string
	ContactBranch                       int32
	ID, ConnectionID, Kind, Mode        string
	FirstBodyID, FirstGeometryID        string
	SecondBodyID, SecondGeometryID      string
	Value                               float64
	DirectionRelation, DistanceRelation string
	AngleReferenceDirection             *[3]float64
	SpatialAngleBranchDirection         *[3]float64
	AngleBranchState                    *AssemblyAngleBranchState
	FixedPose                           *AssemblyPose
}

type AssemblyAngleBranchState struct {
	WrappedAngle, UnwrappedAngle float64
	Winding                      int64
}

type AssemblyConstraintRankInfo struct {
	ConstraintID                                  string
	EquationCount, EffectiveRank, IncrementalRank uint64
	DeclaredGenericRank                           uint64
	Role                                          string
}

type AssemblySolvedAngleBranch struct {
	ConstraintID string
	State        AssemblyAngleBranchState
}
type AssemblySolvedAlignmentBranch struct {
	ConstraintID string `json:"constraintId"`
	Direction    string `json:"direction"`
}
type AssemblySolvedDistanceBranch struct {
	ConstraintID string `json:"constraintId"`
	Side         string `json:"side"`
}

type AssemblyEquationResidual struct {
	EquationID, ConnectionID, ConstraintID string
	EquationIndex                          uint64
	NormalizedValue                        float64
}

type AssemblyComponentDof struct {
	ComponentID          string                   `json:"componentId"`
	BodyIDs              []string                 `json:"bodyIds"`
	TangentVariableCount uint64                   `json:"tangentVariableCount"`
	JacobianRank         uint64                   `json:"jacobianRank"`
	RelativeDof          uint64                   `json:"relativeDof"`
	GaugeDof             uint64                   `json:"gaugeDof"`
	Solved               bool                     `json:"solved"`
	TangentClusterIDs    []string                 `json:"tangentClusterIds"`
	NullSpaceBasis       [][]float64              `json:"nullSpaceBasis"`
	SingularValues       []float64                `json:"singularValues"`
	RankThreshold        float64                  `json:"rankThreshold"`
	Preference           AssemblyMotionPreference `json:"preference"`
	Freedoms             []AssemblyBodyFreedom    `json:"freedoms"`
}

type AssemblySolveDiagnostic struct {
	Code, ComponentID, Detail string
	BodyIDs, ConstraintIDs    []string
}

type AssemblySolveIntent struct {
	MovingBodyIDs, ReferenceBodyIDs []string
	PreferencePolicy                string
}

type AssemblySolverProfile struct {
	SchemaVersion                                                   uint32
	MaxIterations                                                   uint64
	LengthTolerance, AngleTolerance                                 float64
	ClassificationLengthTolerance, ClassificationAngleTolerance     float64
	TranslationStepTolerance, RotationStepTolerance                 float64
	DegeneracyTolerance, FiniteDifferenceStep, InitialDamping       float64
	RankTolerance                                                   float64
	TranslationFiniteDifferenceStep, RotationFiniteDifferenceStep   float64
	RankAbsoluteTolerance, RankRelativeTolerance, GradientTolerance float64
	MotionLengthScale, MotionAngleScale, PreferenceTolerance        float64
	ObjectiveTolerance                                              float64
	MaxPreferenceIterations                                         *uint64
	MaxConflictProbes                                               uint64
	VerifyAnalyticJacobians                                         bool
	JacobianCheckTolerance                                          float64
}

type AssemblyDebugOptions struct {
	CaptureEvaluations bool
	CaptureMatrices    bool
	ByteBudget         uint64
}
type assemblyDebugKey struct{}
type assemblyReplayBudgetKey struct{}

// WithAssemblyReplayBudget is an explicit offline experiment override. Normal
// command contexts keep the production per-RPC deadline unchanged.
func WithAssemblyReplayBudget(ctx context.Context, budget time.Duration) context.Context {
	return context.WithValue(ctx, assemblyReplayBudgetKey{}, budget)
}

func WithAssemblyDebug(ctx context.Context, options AssemblyDebugOptions) context.Context {
	return context.WithValue(ctx, assemblyDebugKey{}, options)
}

type AssemblySolveOptions struct {
	Debug                 *AssemblyDebugOptions
	DisableConflictProbes bool
	CaptureReplay         func([]byte, error)

	AffectedBodyIDs []string
	Intent          *AssemblySolveIntent
	SolverProfile   *AssemblySolverProfile
	DragTarget      *AssemblyDragTarget
}

type AssemblyDragTarget struct {
	BodyID                    string       `json:"bodyId"`
	LocalGrabPoint            [3]float64   `json:"localGrabPoint"`
	TargetPose                AssemblyPose `json:"targetPose"`
	FrameRotation             [4]float64   `json:"frameRotation"`
	TranslationComponents     [3]bool      `json:"translationComponents"`
	RotationComponents        [3]bool      `json:"rotationComponents"`
	TargetSequence            uint64       `json:"targetSequence"`
	HoldTranslationComponents [3]bool      `json:"holdTranslationComponents,omitzero"`
	HoldRotationComponents    [3]bool      `json:"holdRotationComponents,omitzero"`
}

type AssemblyInteractionEvidence struct {
	Status            string  `json:"status"`
	HardFeasible      bool    `json:"hardFeasible"`
	TargetConverged   bool    `json:"targetConverged"`
	EligibleForCommit bool    `json:"eligibleForCommit"`
	TargetError       float64 `json:"targetError"`
	TargetOptimality  float64 `json:"targetOptimality"`
	TargetSequence    uint64  `json:"targetSequence"`
	TerminationStage  string  `json:"terminationStage"`
	TerminationReason string  `json:"terminationReason"`
	Iterations        uint64  `json:"iterations"`
	Restorations      uint64  `json:"restorations"`
	HardError         float64 `json:"hardError"`
	HoldOptimality    float64 `json:"holdOptimality"`
	HoldConverged     bool    `json:"holdConverged"`
	ContinuationSteps uint64  `json:"continuationSteps,omitempty"`
}

type AssemblySolve struct {
	DistanceBranches                                                                                              []AssemblySolvedDistanceBranch  `json:"distanceBranches,omitempty"`
	AlignmentBranches                                                                                             []AssemblySolvedAlignmentBranch `json:"alignmentBranches,omitempty"`
	Interaction                                                                                                   *AssemblyInteractionEvidence    `json:"interaction,omitempty"`
	GroupEvidence                                                                                                 []AssemblyGroupSolveEvidence    `json:"groupEvidence,omitempty"`
	SolverBuild                                                                                                   string
	Status, Classification, Diagnostic                                                                            string
	Bodies                                                                                                        []AssemblyBody
	EquationResiduals                                                                                             []AssemblyEquationResidual
	Components                                                                                                    []AssemblyComponentDof
	RedundantConstraintIDs, UnsatisfiedConstraintIDs, ConflictingConstraintIDs, SuspectedConflictingConstraintIDs []string
	ConstraintRanks                                                                                               []AssemblyConstraintRankInfo
	AngleBranches                                                                                                 []AssemblySolvedAngleBranch
	Diagnostics                                                                                                   []AssemblySolveDiagnostic
	Iterations                                                                                                    uint64
	NormalizedResidual                                                                                            float64
}

type AssemblyGroupSolvedRelation struct {
	InstanceID   string
	RelativePose AssemblyPose
}

type AssemblyGroupSolveEvidence struct {
	GroupID, InputDigest                       string
	MemberIDs, InternalConstraintIDs           []string
	Relations                                  []AssemblyGroupSolvedRelation
	StageStatus, StageBuild, StageResultDigest string
	CompiledConstraints                        []AssemblyConstraint
}

func protoPose(value AssemblyPose) *workerv1.RigidPose {
	return &workerv1.RigidPose{Translation: &workerv1.Vec3{X: value.Translation[0], Y: value.Translation[1], Z: value.Translation[2]},
		Rotation: &workerv1.Quaternion{X: value.Rotation[0], Y: value.Rotation[1], Z: value.Rotation[2], W: value.Rotation[3]}}
}

func (client *Client) SolveAssembly(ctx context.Context, requestID string, bodies []AssemblyBody,
	geometryValues []AssemblyGeometry, constraints []AssemblyConstraint) (AssemblySolve, error) {
	return client.SolveAssemblyWithOptions(ctx, requestID, bodies, geometryValues, constraints, AssemblySolveOptions{})
}

func (client *Client) SolveAssemblyWithOptions(ctx context.Context, requestID string, bodies []AssemblyBody,
	geometryValues []AssemblyGeometry, constraints []AssemblyConstraint, options AssemblySolveOptions) (AssemblySolve, error) {
	budget := 10 * time.Second
	if replayBudget, ok := ctx.Value(assemblyReplayBudgetKey{}).(time.Duration); ok && replayBudget > 0 {
		budget = replayBudget
	}
	ctx, cancel := context.WithTimeout(ctx, budget)
	defer cancel()
	if options.Debug == nil {
		if debug, ok := ctx.Value(assemblyDebugKey{}).(AssemblyDebugOptions); ok {
			options.Debug = &debug
		}
	}
	finishCompile := perf.Start(ctx, "assembly-request-compile")
	request, compileErr := CompileAssemblyRequest(requestID, bodies, geometryValues, constraints, options)
	finishCompile()
	if compileErr != nil {
		return AssemblySolve{}, compileErr
	}
	start := time.Now()
	finishRPC := perf.Start(ctx, "assembly-rpc")
	response, err := client.worker.SolveAssembly(ctx, request)
	finishRPC()
	if response != nil && response.Metrics != nil {
		m := response.Metrics
		for _, metric := range []struct {
			name string
			ms   float64
		}{
			{"assembly-kernel", m.SolveMs}, {"assembly-kernel-compile", m.InputCompileMs},
			{"assembly-kernel-hard", m.HardFeasibilityMs}, {"assembly-kernel-preference", m.PreferenceMs},
			{"assembly-kernel-retraction", m.FeasibilityRetractionMs},
		} {
			perf.RecordDuration(ctx, metric.name, time.Duration(metric.ms*float64(time.Millisecond)))
		}
	}
	if options.CaptureReplay != nil {
		data, captureErr := makeAssemblyReplayBudget(request, response, err, ReplayBudget(ctx, start))
		options.CaptureReplay(data, captureErr)
	}
	if err != nil {
		return AssemblySolve{}, fmt.Errorf("solve assembly: %w", err)
	}
	defer perf.Start(ctx, "assembly-response-decode")()
	result := AssemblySolve{SolverBuild: response.GetSolverBuild(), Status: response.GetStatus(), Classification: response.GetClassification(), Diagnostic: response.GetDiagnostic(), Iterations: response.GetIterations(), NormalizedResidual: response.GetNormalizedResidual(), RedundantConstraintIDs: response.GetRedundantConstraintIds(), UnsatisfiedConstraintIDs: response.GetUnsatisfiedConstraintIds(), ConflictingConstraintIDs: response.GetConflictingConstraintIds(), SuspectedConflictingConstraintIDs: response.GetSuspectedConflictingConstraintIds()}
	if v := response.GetInteraction(); v != nil {
		status := strings.TrimPrefix(v.Status.String(), "ASSEMBLY_INTERACTION_")
		result.Interaction = &AssemblyInteractionEvidence{Status: status, HardFeasible: v.HardFeasible, TargetConverged: v.TargetConverged, EligibleForCommit: v.EligibleForCommit, TargetError: v.TargetError, TargetOptimality: v.TargetOptimality, TargetSequence: v.TargetSequence, TerminationStage: v.TerminationStage, TerminationReason: v.TerminationReason, Iterations: v.Iterations, Restorations: v.Restorations, HardError: v.HardError, HoldOptimality: v.HoldOptimality, HoldConverged: v.HoldConverged}
	}
	for _, body := range response.GetBodies() {
		result.Bodies = append(result.Bodies, AssemblyBody{ID: body.GetId(), Pose: AssemblyPose{
			Translation: [3]float64{body.GetPose().GetTranslation().GetX(), body.GetPose().GetTranslation().GetY(), body.GetPose().GetTranslation().GetZ()},
			Rotation:    [4]float64{body.GetPose().GetRotation().GetX(), body.GetPose().GetRotation().GetY(), body.GetPose().GetRotation().GetZ(), body.GetPose().GetRotation().GetW()}}})
	}
	for _, value := range response.GetEquationResiduals() {
		result.EquationResiduals = append(result.EquationResiduals, AssemblyEquationResidual{EquationID: value.GetEquationId(), ConnectionID: value.GetConnectionId(), ConstraintID: value.GetConstraintId(), EquationIndex: value.GetEquationIndex(), NormalizedValue: value.GetNormalizedValue()})
	}
	for _, value := range response.GetComponents() {
		component := AssemblyComponentDof{Freedoms: []AssemblyBodyFreedom{}, ComponentID: value.GetComponentId(), BodyIDs: value.GetBodyIds(), TangentVariableCount: value.GetTangentVariableCount(), JacobianRank: value.GetJacobianRank(), RelativeDof: value.GetRelativeDof(), GaugeDof: value.GetGaugeDof(), Solved: value.GetSolved(), TangentClusterIDs: value.GetTangentClusterIds(), SingularValues: value.GetSingularValues(), RankThreshold: value.GetRankThreshold()}
		for _, basis := range value.GetNullSpaceBasis() {
			component.NullSpaceBasis = append(component.NullSpaceBasis, append([]float64(nil), basis.GetValues()...))
		}
		if p := value.GetPreference(); p != nil {
			component.Preference = AssemblyMotionPreference{Bodies: []AssemblyBodyMotion{}, Status: PreferenceStatus(p.GetStatus()), GeometricallyFeasible: p.GetGeometricallyFeasible(), ReferenceObjective: p.GetReferenceObjective(), TotalObjective: p.GetTotalObjective(), ReferenceOptimality: p.GetReferenceOptimality(), TotalOptimality: p.GetTotalOptimality(), LengthScale: p.GetLengthScale(), AngleScale: p.GetAngleScale(), Iterations: p.GetIterations()}
			for _, b := range p.GetBodies() {
				component.Preference.Bodies = append(component.Preference.Bodies, AssemblyBodyMotion{BodyID: b.GetBodyId(), Role: MotionRole(b.GetRole()), Translation: b.GetTranslation(), Rotation: b.GetRotation()})
			}
		}
		for _, f := range value.GetFreedoms() {
			freedom := AssemblyBodyFreedom{AllowedBasis: [][]float64{}, BlockedBasis: [][]float64{}, TranslationDirections: [][3]float64{}, Rotations: []AssemblyScrewFreedom{}, BodyID: f.GetBodyId(), RelativeToBodyID: f.GetRelativeToBodyId(), Kind: FreedomKind(f.GetKind()), TranslationDof: f.GetTranslationDof(), RotationDof: f.GetRotationDof(), RankThreshold: f.GetRankThreshold(), LinearizationPose: assemblyPose(f.GetLinearizationPose())}
			for _, b := range f.GetAllowedBasis() {
				freedom.AllowedBasis = append(freedom.AllowedBasis, append([]float64(nil), b.GetValues()...))
			}
			for _, b := range f.GetBlockedBasis() {
				freedom.BlockedBasis = append(freedom.BlockedBasis, append([]float64(nil), b.GetValues()...))
			}
			for _, d := range f.GetTranslationDirections() {
				freedom.TranslationDirections = append(freedom.TranslationDirections, assemblyVector(d))
			}
			for _, axis := range f.GetRotations() {
				freedom.Rotations = append(freedom.Rotations, AssemblyScrewFreedom{Direction: assemblyVector(axis.GetDirection()), AxisPoint: assemblyVector(axis.GetAxisPoint()), Pitch: axis.GetPitch()})
			}
			component.Freedoms = append(component.Freedoms, freedom)
		}
		result.Components = append(result.Components, component)
	}
	for _, value := range response.GetConstraintRanks() {
		result.ConstraintRanks = append(result.ConstraintRanks, AssemblyConstraintRankInfo{ConstraintID: value.GetConstraintId(), EquationCount: value.GetEquationCount(), EffectiveRank: value.GetEffectiveRank(), IncrementalRank: value.GetIncrementalRank(), DeclaredGenericRank: value.GetDeclaredGenericRank(), Role: value.GetRole()})
	}
	for _, value := range response.GetAngleBranches() {
		state := value.GetState()
		result.AngleBranches = append(result.AngleBranches, AssemblySolvedAngleBranch{ConstraintID: value.GetConstraintId(), State: AssemblyAngleBranchState{WrappedAngle: state.GetWrappedAngle(), UnwrappedAngle: state.GetUnwrappedAngle(), Winding: state.GetWinding()}})
	}
	for _, value := range response.GetAlignmentBranches() {
		result.AlignmentBranches = append(result.AlignmentBranches, AssemblySolvedAlignmentBranch{ConstraintID: value.GetConstraintId(), Direction: strings.TrimPrefix(value.GetDirection().String(), "ALIGNMENT_DIRECTION_")})
	}
	for _, value := range response.GetDistanceBranches() {
		result.DistanceBranches = append(result.DistanceBranches, AssemblySolvedDistanceBranch{ConstraintID: value.GetConstraintId(), Side: strings.TrimPrefix(value.GetSide().String(), "DISTANCE_SIDE_")})
	}
	for _, value := range response.GetDiagnostics() {
		result.Diagnostics = append(result.Diagnostics, AssemblySolveDiagnostic{Code: value.GetCode(), ComponentID: value.GetComponentId(), Detail: value.GetDetail(), BodyIDs: value.GetBodyIds(), ConstraintIDs: value.GetConstraintIds()})
	}
	return result, nil
}

func (client *Client) SolveSketch(ctx context.Context, requestID string, model SketchModel) (SketchSolve, error) {
	// A bounded native dimension continuation can require several exact solves.
	ctx, cancel := context.WithTimeout(ctx, 15*time.Second)
	defer cancel()
	input := &workerv1.SketchModel{SchemaVersion: 1}
	for _, point := range model.Points {
		input.Points = append(input.Points, &workerv1.SketchPoint{Id: point.ID, Point: &workerv1.Vec2{X: point.X, Y: point.Y}, Role: point.Role})
	}
	for _, line := range model.Lines {
		input.Lines = append(input.Lines, &workerv1.SketchLine{Id: line.ID, Start: &workerv1.Vec2{X: line.StartX, Y: line.StartY}, End: &workerv1.Vec2{X: line.EndX, Y: line.EndY}, Role: line.Role})
	}
	for _, circle := range model.Circles {
		input.Circles = append(input.Circles, &workerv1.SketchCircle{Id: circle.ID, Center: &workerv1.Vec2{X: circle.CenterX, Y: circle.CenterY}, Radius: circle.Radius, Role: circle.Role})
	}
	for _, arc := range model.Arcs {
		input.Arcs = append(input.Arcs, &workerv1.SketchArc{Id: arc.ID, Center: &workerv1.Vec2{X: arc.CenterX, Y: arc.CenterY}, Radius: arc.Radius, StartAngle: arc.StartAngle, EndAngle: arc.EndAngle, Role: arc.Role})
	}
	for _, e := range model.Ellipses {
		input.Ellipses = append(input.Ellipses, &workerv1.SketchEllipse{Id: e.ID, Role: e.Role, Center: &workerv1.Vec2{X: e.CenterX, Y: e.CenterY}, MajorRadius: e.MajorRadius, MinorRadius: e.MinorRadius, Rotation: e.Rotation})
	}
	for _, e := range model.EllipticalArcs {
		input.EllipticalArcs = append(input.EllipticalArcs, &workerv1.SketchEllipticalArc{Id: e.ID, Role: e.Role, Center: &workerv1.Vec2{X: e.CenterX, Y: e.CenterY}, MajorRadius: e.MajorRadius, MinorRadius: e.MinorRadius, Rotation: e.Rotation, StartAngle: e.StartAngle, EndAngle: e.EndAngle})
	}
	for _, spline := range model.Splines {
		value := &workerv1.SketchSpline{Id: spline.ID, Degree: spline.Degree, Closed: spline.Closed, Role: spline.Role, Mode: spline.Mode, Knots: spline.Knots, Multiplicities: spline.Multiplicities, Weights: spline.Weights, Periodic: spline.Periodic, ParameterStart: spline.ParameterStart, ParameterEnd: spline.ParameterEnd}
		for _, point := range spline.ControlPoints {
			value.ControlPoints = append(value.ControlPoints, &workerv1.Vec2{X: point[0], Y: point[1]})
		}
		for _, p := range spline.Poles {
			value.Poles = append(value.Poles, &workerv1.Vec2{X: p[0], Y: p[1]})
		}
		input.Splines = append(input.Splines, value)
	}
	for _, constraint := range model.Constraints {
		value := &workerv1.SketchConstraint{Id: constraint.ID, Kind: constraint.Kind, FixedPoint: &workerv1.Vec2{X: constraint.FixedX, Y: constraint.FixedY}, Value: constraint.Value, Unit: constraint.Unit, Internal: constraint.Internal, SelfMirrorMode: constraint.SelfMirrorMode}
		for _, reference := range constraint.References {
			index := uint32(0)
			if reference.ControlPointIndex != nil {
				index = uint32(*reference.ControlPointIndex)
			}
			value.References = append(value.References, &workerv1.SketchGeometryRef{Target: reference.Target, EntityId: reference.EntityID,
				SubElement: reference.SubElement, ControlPointIndex: index})
		}
		input.Constraints = append(input.Constraints, value)
	}
	for _, target := range model.DragTargets {
		ref := &workerv1.SketchGeometryRef{Target: target.Reference.Target, EntityId: target.Reference.EntityID, SubElement: target.Reference.SubElement}
		if target.Reference.ControlPointIndex != nil {
			ref.ControlPointIndex = uint32(*target.Reference.ControlPointIndex)
		}
		input.DragTargets = append(input.DragTargets, &workerv1.SketchDragTarget{Reference: ref, Point: &workerv1.Vec2{X: target.X, Y: target.Y}})
	}
	finishRPC := perf.Start(ctx, "sketch-rpc")
	response, err := client.worker.SolveSketch(ctx, &workerv1.SolveSketchRequest{RequestId: requestID, Sketch: input})
	finishRPC()
	if response != nil {
		perf.RecordDuration(ctx, "sketch-kernel", time.Duration(response.KernelSolveMs*float64(time.Millisecond)))
	}
	if err != nil {
		return SketchSolve{}, fmt.Errorf("solve sketch: %w", err)
	}
	result := SketchSolve{Status: sketchSolveStatus(response.GetStatus()), DegreesOfFreedom: int(response.GetDegreesOfFreedom()), Diagnostic: response.GetDiagnostic(), ConflictingConstraintIDs: response.GetConflictingConstraintIds(), RedundantConstraintIDs: response.GetRedundantConstraintIds()}
	for _, point := range response.GetSketch().GetPoints() {
		result.Model.Points = append(result.Model.Points, SketchPoint{ID: point.GetId(), X: point.GetPoint().GetX(), Y: point.GetPoint().GetY(), Role: point.GetRole()})
	}
	for _, line := range response.GetSketch().GetLines() {
		result.Model.Lines = append(result.Model.Lines, SketchLine{ID: line.GetId(), StartX: line.GetStart().GetX(), StartY: line.GetStart().GetY(), EndX: line.GetEnd().GetX(), EndY: line.GetEnd().GetY(), Role: line.GetRole()})
	}
	for _, circle := range response.GetSketch().GetCircles() {
		result.Model.Circles = append(result.Model.Circles, SketchCircle{ID: circle.GetId(), CenterX: circle.GetCenter().GetX(), CenterY: circle.GetCenter().GetY(), Radius: circle.GetRadius(), Role: circle.GetRole()})
	}
	for _, arc := range response.GetSketch().GetArcs() {
		result.Model.Arcs = append(result.Model.Arcs, SketchArc{ID: arc.GetId(), CenterX: arc.GetCenter().GetX(), CenterY: arc.GetCenter().GetY(), Radius: arc.GetRadius(), StartAngle: arc.GetStartAngle(), EndAngle: arc.GetEndAngle(), Role: arc.GetRole()})
	}
	for _, e := range response.GetSketch().GetEllipses() {
		result.Model.Ellipses = append(result.Model.Ellipses, SketchEllipse{ID: e.GetId(), Role: e.GetRole(), CenterX: e.GetCenter().GetX(), CenterY: e.GetCenter().GetY(), MajorRadius: e.GetMajorRadius(), MinorRadius: e.GetMinorRadius(), Rotation: e.GetRotation()})
	}
	for _, e := range response.GetSketch().GetEllipticalArcs() {
		result.Model.EllipticalArcs = append(result.Model.EllipticalArcs, SketchEllipticalArc{ID: e.GetId(), Role: e.GetRole(), CenterX: e.GetCenter().GetX(), CenterY: e.GetCenter().GetY(), MajorRadius: e.GetMajorRadius(), MinorRadius: e.GetMinorRadius(), Rotation: e.GetRotation(), StartAngle: e.GetStartAngle(), EndAngle: e.GetEndAngle()})
	}
	for _, spline := range response.GetSketch().GetSplines() {
		value := SketchSpline{ID: spline.GetId(), Degree: spline.GetDegree(), Closed: spline.GetClosed(), Role: spline.GetRole(), Mode: spline.GetMode(), Knots: spline.GetKnots(), Multiplicities: spline.GetMultiplicities(), Weights: spline.GetWeights(), Periodic: spline.GetPeriodic(), ParameterStart: spline.GetParameterStart(), ParameterEnd: spline.GetParameterEnd()}
		for _, point := range spline.GetControlPoints() {
			value.ControlPoints = append(value.ControlPoints, [2]float64{point.GetX(), point.GetY()})
		}
		for _, p := range spline.GetPoles() {
			value.Poles = append(value.Poles, [2]float64{p.GetX(), p.GetY()})
		}
		result.Model.Splines = append(result.Model.Splines, value)
	}
	result.Model.Constraints = model.Constraints
	return result, nil
}

func (client *Client) ProjectExternalGeometry(ctx context.Context, requestID string,
	source ExternalProjectionSource, frame ExternalProjectionFrame) (ProjectedExternalGeometry, error) {
	ctx, cancel := context.WithTimeout(ctx, 5*time.Second)
	defer cancel()
	topologyType := workerv1.PersistentTopologyType_PERSISTENT_TOPOLOGY_TYPE_UNSPECIFIED
	switch source.TopologyType {
	case "EDGE":
		topologyType = workerv1.PersistentTopologyType_PERSISTENT_TOPOLOGY_TYPE_EDGE
	case "VERTEX":
		topologyType = workerv1.PersistentTopologyType_PERSISTENT_TOPOLOGY_TYPE_VERTEX
	}
	vec3 := func(value [3]float64) *workerv1.Vec3 {
		return &workerv1.Vec3{X: value[0], Y: value[1], Z: value[2]}
	}
	evidence := &workerv1.SelectionEvidence{GeometryType: source.GeometryType,
		Origin: vec3(source.Origin), Direction: vec3(source.Direction), EvidenceDigest: source.EvidenceDigest, XDirection: vec3(source.XDirection), RadiusMm: source.RadiusMM, MinorRadiusMm: source.MinorRadiusMM}
	if source.MeasureSI != nil {
		evidence.MeasureSi = source.MeasureSI
	}
	if source.ParameterStart != nil {
		evidence.ParameterStart = source.ParameterStart
	}
	if source.ParameterEnd != nil {
		evidence.ParameterEnd = source.ParameterEnd
	}
	response, err := client.worker.ProjectExternalGeometry(ctx, &workerv1.ProjectExternalGeometryRequest{
		RequestId: requestID, ProjectionKind: "ORTHOGONAL", SourceKind: source.SourceKind,
		Source: &workerv1.ResolvedTopologyElement{GeometryId: source.GeometryID, GeometryKey: source.GeometryKey,
			TopologyType: topologyType, LocalId: source.LocalID, Evidence: evidence},
		Frame: &workerv1.SketchProjectionFrame{Origin: vec3(frame.Origin), XDirection: vec3(frame.XDirection), Normal: vec3(frame.Normal)},
	})
	if err != nil {
		return ProjectedExternalGeometry{}, fmt.Errorf("project external geometry: %w", err)
	}
	result := ProjectedExternalGeometry{Status: response.GetStatus(), DiagnosticCode: response.GetDiagnosticCode(),
		Diagnostic: response.GetDiagnostic(), SourceDigest: response.GetSourceDigest(), Kind: response.GetGeometryKind(),
		Radius: response.GetRadius(), MajorRadius: response.GetMajorRadius(), MinorRadius: response.GetMinorRadius(), Rotation: response.GetRotation(), StartAngle: response.GetStartAngle(), EndAngle: response.GetEndAngle()}
	if value := response.GetPoint(); value != nil {
		result.Point = [2]float64{value.GetX(), value.GetY()}
	}
	if value := response.GetStart(); value != nil {
		result.Start = [2]float64{value.GetX(), value.GetY()}
	}
	if value := response.GetEnd(); value != nil {
		result.End = [2]float64{value.GetX(), value.GetY()}
	}
	if value := response.GetCenter(); value != nil {
		result.Center = [2]float64{value.GetX(), value.GetY()}
	}
	return result, nil
}

func Open(address string, options ...grpc.DialOption) (*Client, error) {
	options = append(options,
		geometryrpc.ClientOptions(),
		grpc.WithTransportCredentials(insecure.NewCredentials()),
		grpc.WithStatsHandler(otelgrpc.NewClientHandler()),
	)
	connection, err := grpc.NewClient(address, options...)
	if err != nil {
		return nil, fmt.Errorf("create geometry worker client: %w", err)
	}
	return &Client{
		connection: connection,
		worker:     workerv1.NewGeometryWorkerClient(connection),
	}, nil
}

func (client *Client) Close() error { return client.connection.Close() }

func (client *Client) Ping(ctx context.Context) (*workerv1.PingResponse, error) {
	ctx, cancel := context.WithTimeout(ctx, 3*time.Second)
	defer cancel()
	return client.worker.Ping(ctx, &workerv1.PingRequest{})
}

func (client *Client) WorkerFor(geometryKey string) string {
	if value, ok := client.workers.Load(geometryKey); ok {
		return value.(string)
	}
	return ""
}

func (client *Client) GetTopology(
	ctx context.Context, geometryID string, brep []byte, topologyType string, localID uint64,
) (*workerv1.GetTopologyResponse, string, error) {
	ctx, cancel := context.WithTimeout(ctx, 15*time.Second)
	defer cancel()
	var header metadata.MD
	response, err := client.worker.GetTopology(ctx, &workerv1.GetTopologyRequest{
		GeometryId: geometryID, BrepData: brep, TopologyType: topologyType, LocalId: localID,
	}, grpc.Header(&header))
	if err != nil {
		return nil, "", fmt.Errorf("query B-Rep topology: %w", err)
	}
	recordTopologyTiming(ctx, response)
	workerID := ""
	if values := header.Get("x-occccad-worker-id"); len(values) > 0 {
		workerID = values[0]
	}
	return response, workerID, nil
}

func (client *Client) ExpandEdges(ctx context.Context, geometryID string, brep ArtifactReference, kind string, localID uint64, scope string) ([]uint64, error) {
	ctx, cancel := context.WithTimeout(ctx, 30*time.Second)
	defer cancel()
	response, err := client.worker.GetTopology(ctx, &workerv1.GetTopologyRequest{
		GeometryId: geometryID, BrepArtifact: artifactProto(brep), TopologyType: kind, LocalId: localID, EdgeScope: scope,
	})
	if err != nil {
		return nil, err
	}
	return response.ScopedEdgeIds, nil
}

func (client *Client) GetTopologyFromArtifact(
	ctx context.Context, geometryID string, brep ArtifactReference, topologyType string, localID uint64,
) (*workerv1.GetTopologyResponse, string, error) {
	ctx, cancel := context.WithTimeout(ctx, 2*time.Hour)
	defer cancel()
	var header metadata.MD
	response, err := client.worker.GetTopology(ctx, &workerv1.GetTopologyRequest{
		GeometryId: geometryID, BrepArtifact: artifactProto(brep), TopologyType: topologyType, LocalId: localID, Speculative: PartRuntime(ctx).Speculative,
	}, grpc.Header(&header))
	if err != nil {
		return nil, "", fmt.Errorf("query B-Rep topology: %w", err)
	}
	recordTopologyTiming(ctx, response)
	workerID := ""
	if values := header.Get("x-occccad-worker-id"); len(values) > 0 {
		workerID = values[0]
	}
	return response, workerID, nil
}

func recordTopologyTiming(ctx context.Context, response *workerv1.GetTopologyResponse) {
	perf.RecordDuration(ctx, "topology-queue", time.Duration(response.GetQueueMs()*float64(time.Millisecond)))
	perf.RecordDuration(ctx, "topology-load", time.Duration(response.GetLoadMs()*float64(time.Millisecond)))
	perf.RecordDuration(ctx, "topology-query", time.Duration(response.GetQueryMs()*float64(time.Millisecond)))
}

func (client *Client) rememberWorker(ctx context.Context, geometryKey string, header metadata.MD) {
	if values := header.Get("x-occccad-worker-id"); len(values) > 0 && values[0] != "" {
		client.workers.Store(geometryKey, values[0])
		return
	}
	if ping, err := client.worker.Ping(ctx, &workerv1.PingRequest{}); err == nil && ping.GetWorkerId() != "" {
		client.workers.Store(geometryKey, ping.GetWorkerId())
	}
}

func (client *Client) EvaluateRectangularPad(
	ctx context.Context,
	requestID string,
	geometryKey string,
	originX float64,
	originY float64,
	width float64,
	height float64,
	padLength float64,
	plane string,
) (*workerv1.EvaluatePartResponse, error) {
	return client.EvaluatePart(ctx, requestID, geometryKey, []RectangularPad{{
		OriginX: originX, OriginY: originY, Width: width, Height: height,
		Length: padLength, Plane: plane,
	}}, nil)
}

func (client *Client) Tessellate(ctx context.Context, id string, brep ArtifactReference, linear, angular float64, output string) (*workerv1.TessellateResponse, error) {
	ctx, cancel := context.WithTimeout(ctx, 45*time.Second)
	defer cancel()
	finish := perf.Start(ctx, "visual-rpc")
	defer finish()
	return client.worker.Tessellate(ctx, &workerv1.TessellateRequest{GeometryId: id, Brep: artifactProto(brep),
		LinearDeflection: linear, AngularDeflection: angular, VisualOutputKey: output})
}

func (client *Client) EvaluatePart(
	ctx context.Context,
	requestID string,
	geometryKey string,
	pads []RectangularPad,
	baseBRep []byte,
) (*workerv1.EvaluatePartResponse, error) {
	ctx, cancel := context.WithTimeout(ctx, 15*time.Second)
	defer cancel()
	protoPads := make([]*workerv1.RectangularPadSpec, 0, len(pads))
	for _, pad := range pads {
		protoPads = append(protoPads, &workerv1.RectangularPadSpec{
			OriginX: pad.OriginX, OriginY: pad.OriginY, Width: pad.Width,
			Height: pad.Height, PadLength: pad.Length, Units: "mm", Plane: pad.Plane,
		})
	}
	var header metadata.MD
	response, err := client.worker.EvaluatePart(ctx, &workerv1.EvaluatePartRequest{
		RequestId: requestID, GeometryKey: geometryKey,
		RectangularPads: protoPads, BaseBrepData: baseBRep,
	}, grpc.Header(&header))
	if err != nil {
		return nil, fmt.Errorf("evaluate Part feature chain: %w", err)
	}
	client.rememberWorker(ctx, geometryKey, header)
	return response, nil
}

func (client *Client) EvaluatePartFromArtifact(
	ctx context.Context, requestID, geometryKey string, pads []RectangularPad,
	baseBRep ArtifactReference, brepOutputKey, glbOutputKey string,
) (*workerv1.EvaluatePartResponse, error) {
	ctx, cancel := context.WithTimeout(ctx, 2*time.Hour)
	defer cancel()
	protoPads := make([]*workerv1.RectangularPadSpec, 0, len(pads))
	for _, pad := range pads {
		protoPads = append(protoPads, &workerv1.RectangularPadSpec{
			OriginX: pad.OriginX, OriginY: pad.OriginY, Width: pad.Width,
			Height: pad.Height, PadLength: pad.Length, Units: "mm", Plane: pad.Plane,
		})
	}
	request := &workerv1.EvaluatePartRequest{RequestId: requestID, GeometryKey: geometryKey,
		RectangularPads: protoPads,
		BrepOutputKey:   brepOutputKey, GlbOutputKey: glbOutputKey}
	if baseBRep.ObjectKey != "" {
		request.BaseBrepArtifact = artifactProto(baseBRep)
	}
	var header metadata.MD
	finishRPC := perf.Start(ctx, "part-rpc")
	response, err := client.worker.EvaluatePart(ctx, request, grpc.Header(&header))
	finishRPC()
	if err != nil {
		return nil, fmt.Errorf("evaluate Part feature chain: %w", err)
	}
	client.rememberWorker(ctx, geometryKey, header)
	return response, nil
}

func (client *Client) EvaluateProfilePart(ctx context.Context, requestID, geometryKey string, pads []ProfilePad, baseBRep []byte, seeds ...*workerv1.ImportTopologySeed) (*workerv1.EvaluatePartResponse, error) {
	ctx, cancel := context.WithTimeout(ctx, 15*time.Second)
	defer cancel()
	var header metadata.MD
	finishRPC := perf.Start(ctx, "part-memory-rpc")
	defer finishRPC()
	response, err := client.worker.EvaluatePart(ctx, &workerv1.EvaluatePartRequest{RequestId: requestID, GeometryKey: geometryKey,
		ProfilePads: profilePadsProto(pads), BaseBrepData: baseBRep,
		TopologyPolicy: topologyNamingPolicyProto(), ImportSeed: firstImportSeed(seeds), ForceCold: PartRuntime(ctx).ForceCold, ExactOnly: PartRuntime(ctx).ExactOnly, RuntimeAffinity: PartRuntime(ctx).Affinity}, grpc.Header(&header))
	if err != nil {
		return nil, fmt.Errorf("evaluate Part profile feature chain: %w", err)
	}
	client.rememberWorker(ctx, geometryKey, header)
	return response, nil
}

func (client *Client) EvaluateProfilePartFromArtifact(ctx context.Context, requestID, geometryKey string, pads []ProfilePad, baseBRep ArtifactReference, brepOutputKey, glbOutputKey string, seeds ...*workerv1.ImportTopologySeed) (*workerv1.EvaluatePartResponse, error) {
	ctx, cancel := context.WithTimeout(ctx, 2*time.Hour)
	defer cancel()
	request := &workerv1.EvaluatePartRequest{RequestId: requestID, GeometryKey: geometryKey,
		ProfilePads: profilePadsProto(pads), BrepOutputKey: brepOutputKey, GlbOutputKey: glbOutputKey}
	options := PartRuntime(ctx)
	request.ForceCold = options.ForceCold
	request.ExactOnly = options.ExactOnly
	request.RuntimeAffinity = options.Affinity
	request.BaseStage = options.BaseStage
	request.NamingSource = options.NamingSource
	request.Continuation = options.Continuation
	request.BaseMeshSeed = options.BaseMeshSeed
	if options.ExactOnly {
		request.GlbOutputKey = ""
	}
	request.TopologyPolicy = topologyNamingPolicyProto()
	request.ImportSeed = firstImportSeed(seeds)
	if baseBRep.ObjectKey != "" {
		request.BaseBrepArtifact = artifactProto(baseBRep)
	}
	var header metadata.MD
	finishRPC := perf.Start(ctx, "part-rpc")
	response, err := client.worker.EvaluatePart(ctx, request, grpc.Header(&header))
	finishRPC()
	if err != nil {
		return nil, fmt.Errorf("evaluate Part profile feature chain: %w", err)
	}
	client.rememberWorker(ctx, geometryKey, header)
	return response, nil
}

func (client *Client) InspectExchange(ctx context.Context, requestID, format string, source ArtifactReference, outputPrefix ...string) (*ExchangeGraph, error) {
	prefix := ""
	if len(outputPrefix) > 0 {
		prefix = outputPrefix[0]
	}
	return client.PrepareExchange(ctx, requestID, format, source, prefix, "")
}

func (client *Client) PrepareExchange(ctx context.Context, requestID, format string, source ArtifactReference, prefix, definition string) (*ExchangeGraph, error) {
	ctx, cancel := context.WithTimeout(ctx, 2*time.Hour)
	defer cancel()
	response, err := client.worker.InspectExchange(ctx, &workerv1.InspectExchangeRequest{
		RequestId: requestID, Format: format, Source: artifactProto(source), ComponentOutputPrefix: prefix, ComponentDefinitionId: definition,
	})
	if err != nil {
		return nil, fmt.Errorf("inspect %s exchange: %w", format, err)
	}
	return response.GetGraph(), nil
}

func (client *Client) ImportExchange(ctx context.Context, requestID, geometryKey, format string,
	source ArtifactReference, definitionID string, brepOutputKey, glbOutputKey string) (*workerv1.EvaluatePartResponse, error) {
	ctx, cancel := context.WithTimeout(ctx, 2*time.Hour)
	defer cancel()
	var header metadata.MD
	response, err := client.worker.ImportExchange(ctx, &workerv1.ImportExchangeRequest{
		RequestId: requestID, GeometryKey: geometryKey, Format: format, Source: artifactProto(source),
		DefinitionId: definitionID, BrepOutputKey: brepOutputKey, GlbOutputKey: glbOutputKey,
	}, grpc.Header(&header))
	if err != nil {
		return nil, fmt.Errorf("import %s exchange: %w", format, err)
	}
	client.rememberWorker(ctx, geometryKey, header)
	return response, nil
}

func (client *Client) ExportExchange(ctx context.Context, requestID, format, outputKey string,
	graph *ExchangeGraph) (ArtifactReference, error) {
	ctx, cancel := context.WithTimeout(ctx, 2*time.Hour)
	defer cancel()
	if err := ValidateExchangeGraph(graph); err != nil {
		return ArtifactReference{}, err
	}
	request := &workerv1.ExportExchangeRequest{RequestId: requestID, Format: format, OutputKey: outputKey, Graph: graph}
	response, err := client.worker.ExportExchange(ctx, request)
	if err != nil {
		return ArtifactReference{}, fmt.Errorf("export %s exchange: %w", format, err)
	}
	result := response.GetResult()
	return ArtifactReference{Backend: result.GetBackend(), ObjectKey: result.GetObjectKey(),
		SHA256: result.GetSha256(), Size: int64(result.GetSizeBytes()), ContentType: result.GetContentType()}, nil
}

func firstImportSeed(seeds []*workerv1.ImportTopologySeed) *workerv1.ImportTopologySeed {
	if len(seeds) > 0 {
		return seeds[0]
	}
	return nil
}

func (client *Client) ResolveSweepFrame(ctx context.Context, requestID string, path *SweepPath) ([3]float64, [3]float64, error) {
	p := profilePadsProto([]ProfilePad{{SweepPath: path}})[0].SweepPath
	r, err := client.worker.ResolveSweepFrame(ctx, &workerv1.ResolveSweepFrameRequest{RequestId: requestID, Path: p})
	if err != nil {
		return [3]float64{}, [3]float64{}, err
	}
	if r.Origin == nil || r.Normal == nil {
		return [3]float64{}, [3]float64{}, fmt.Errorf("SWEEP_PATH_SINGULAR")
	}
	return [3]float64{r.Origin.X, r.Origin.Y, r.Origin.Z}, [3]float64{r.Normal.X, r.Normal.Y, r.Normal.Z}, nil
}

// ResolveLoftCorrespondence is pure. Its accepted choices are persisted with the feature.
func (client *Client) ResolveLoftCorrespondence(ctx context.Context, requestID string, sections []LoftSection, guides ...*workerv1.LoftGuide) ([]LoftSection, error) {
	inputs := profilePadsProto([]ProfilePad{{Sections: sections}})[0].Sections
	response, err := client.worker.ResolveLoftCorrespondence(ctx, &workerv1.ResolveLoftCorrespondenceRequest{RequestId: requestID, Sections: inputs, Guides: guides})
	if err != nil {
		return nil, err
	}
	if len(response.Sections) != len(sections) {
		return nil, fmt.Errorf("invalid loft correspondence response")
	}
	result := append([]LoftSection(nil), sections...)
	for i, choice := range response.Sections {
		if b := choice.Bore; b != nil {
			result[i].Bore = &LoftLoopCorrespondence{LoopID: b.LoopId, SeamEntityID: b.SeamEntityId, SeamAngle: b.SeamAngle, Reversed: b.Reversed}
		}
		result[i].SeamEntityID = choice.SeamEntityId
		result[i].SeamAngle = choice.SeamAngle
		result[i].Reversed = choice.Reversed
		result[i].GuideAnchors = choice.GuideAnchors
		result[i].SeamChoices = nil
		result[i].BoundaryPoints = nil
		for _, seam := range choice.SeamChoices {
			result[i].SeamChoices = append(result[i].SeamChoices, LoftSeamChoice{EntityID: seam.EntityId, Angle: seam.Angle})
		}
		result[i].CorrespondenceResolved = true
		for _, p := range choice.BoundaryPoints {
			result[i].BoundaryPoints = append(result[i].BoundaryPoints, [3]float64{p.X, p.Y, p.Z})
		}
	}
	return result, nil
}

// assemblySolveRequest is shared by RPC execution and read-only diagnostic export.
func assemblySolveRequest(requestID string, bodies []AssemblyBody, geometryValues []AssemblyGeometry, constraints []AssemblyConstraint, options AssemblySolveOptions) *workerv1.SolveAssemblyRequest {
	request := &workerv1.SolveAssemblyRequest{RequestId: requestID, LengthScale: 1, AngleScale: 1, AffectedBodyIds: options.AffectedBodyIDs, DisableConflictProbes: options.DisableConflictProbes}
	if debug := options.Debug; debug != nil {
		request.DebugOptions = &workerv1.AssemblyDebugOptions{CaptureEvaluations: debug.CaptureEvaluations, CaptureMatrices: debug.CaptureMatrices, ByteBudget: debug.ByteBudget}
	}
	if t := options.DragTarget; t != nil {
		request.DragTarget = &workerv1.AssemblyDragTarget{BodyId: t.BodyID, LocalGrabPoint: &workerv1.Vec3{X: t.LocalGrabPoint[0], Y: t.LocalGrabPoint[1], Z: t.LocalGrabPoint[2]}, TargetPose: protoPose(t.TargetPose), FrameRotation: &workerv1.Quaternion{X: t.FrameRotation[0], Y: t.FrameRotation[1], Z: t.FrameRotation[2], W: t.FrameRotation[3]}, TranslationComponents: t.TranslationComponents[:], RotationComponents: t.RotationComponents[:], TargetSequence: t.TargetSequence, HoldTranslationComponents: t.HoldTranslationComponents[:], HoldRotationComponents: t.HoldRotationComponents[:]}
	}
	if options.Intent != nil {
		request.SolveIntent = &workerv1.AssemblySolveIntent{MovingBodyIds: options.Intent.MovingBodyIDs, ReferenceBodyIds: options.Intent.ReferenceBodyIDs, PreferencePolicy: options.Intent.PreferencePolicy}
	}
	if options.SolverProfile != nil {
		profile := options.SolverProfile
		request.SolverProfile = &workerv1.AssemblySolverProfile{SchemaVersion: profile.SchemaVersion,
			MaxIterations: profile.MaxIterations, LengthTolerance: profile.LengthTolerance,
			AngleTolerance:                profile.AngleTolerance,
			ClassificationLengthTolerance: profile.ClassificationLengthTolerance,
			ClassificationAngleTolerance:  profile.ClassificationAngleTolerance,
			TranslationStepTolerance:      profile.TranslationStepTolerance,
			RotationStepTolerance:         profile.RotationStepTolerance,
			DegeneracyTolerance:           profile.DegeneracyTolerance,
			FiniteDifferenceStep:          profile.FiniteDifferenceStep,
			InitialDamping:                profile.InitialDamping, RankTolerance: profile.RankTolerance,
			TranslationFiniteDifferenceStep: profile.TranslationFiniteDifferenceStep,
			RotationFiniteDifferenceStep:    profile.RotationFiniteDifferenceStep,
			RankAbsoluteTolerance:           profile.RankAbsoluteTolerance, RankRelativeTolerance: profile.RankRelativeTolerance,
			GradientTolerance: profile.GradientTolerance, MotionLengthScale: profile.MotionLengthScale,
			MotionAngleScale: profile.MotionAngleScale, PreferenceTolerance: profile.PreferenceTolerance,
			ObjectiveTolerance: profile.ObjectiveTolerance, MaxPreferenceIterations: profile.MaxPreferenceIterations,
			MaxConflictProbes: profile.MaxConflictProbes, VerifyAnalyticJacobians: profile.VerifyAnalyticJacobians,
			JacobianCheckTolerance: profile.JacobianCheckTolerance}
	}
	for _, body := range bodies {
		item := &workerv1.AssemblyBody{Id: body.ID, InitialPose: protoPose(body.Pose)}
		if body.InitialGuess != nil {
			item.InitialGuess = protoPose(*body.InitialGuess)
		}
		request.Bodies = append(request.Bodies, item)
	}
	for _, value := range geometryValues {
		request.Geometry = append(request.Geometry, &workerv1.AssemblyGeometry{Id: value.ID, BodyId: value.BodyID, Kind: value.Kind,
			HalfAngle: value.HalfAngle, ConeLeaf: value.ConeLeaf, MaterialSide: value.MaterialSide,
			Rotation:       &workerv1.Quaternion{X: value.Rotation[0], Y: value.Rotation[1], Z: value.Rotation[2], W: value.Rotation[3]},
			XDirection:     &workerv1.Vec3{X: value.XDirection[0], Y: value.XDirection[1], Z: value.XDirection[2]},
			ParameterStart: value.ParameterStart, ParameterEnd: value.ParameterEnd, LengthUnit: value.LengthUnit,
			Origin:    &workerv1.Vec3{X: value.Origin[0], Y: value.Origin[1], Z: value.Origin[2]},
			Direction: &workerv1.Vec3{X: value.Direction[0], Y: value.Direction[1], Z: value.Direction[2]}, Radius: value.Radius})
	}
	for _, value := range constraints {
		item := &workerv1.AssemblyConstraint{Id: value.ID, Kind: value.Kind, Value: value.Value,
			ContactKind: value.ContactKind, ContactSide: value.ContactSide, ContactBranch: value.ContactBranch, GroupId: value.GroupID,
			ConnectionId: value.ConnectionID, Mode: value.Mode,
			DirectionRelation: value.DirectionRelation, DistanceRelation: value.DistanceRelation,
			First: &workerv1.AssemblyGeometryRef{BodyId: value.FirstBodyID, GeometryId: value.FirstGeometryID}}
		if value.SecondBodyID != "" {
			item.Second = &workerv1.AssemblyGeometryRef{BodyId: value.SecondBodyID, GeometryId: value.SecondGeometryID}
		}
		if value.AngleReferenceGeometryID != "" {
			item.AngleReference = &workerv1.AssemblyGeometryRef{BodyId: value.AngleReferenceBodyID, GeometryId: value.AngleReferenceGeometryID}
			item.ReverseAngleReference = value.ReverseAngleReference
		}
		if value.FixedPose != nil {
			item.FixedPose = protoPose(*value.FixedPose)
		}
		if value.AngleReferenceDirection != nil {
			item.AngleReferenceDirection = &workerv1.Vec3{X: value.AngleReferenceDirection[0], Y: value.AngleReferenceDirection[1], Z: value.AngleReferenceDirection[2]}
		}
		if v := value.SpatialAngleBranchDirection; v != nil {
			item.SpatialAngleBranchDirection = &workerv1.Vec3{X: v[0], Y: v[1], Z: v[2]}
		}
		if value.AngleBranchState != nil {
			item.AngleBranchState = &workerv1.AssemblyAngleBranchState{WrappedAngle: value.AngleBranchState.WrappedAngle, UnwrappedAngle: value.AngleBranchState.UnwrappedAngle, Winding: value.AngleBranchState.Winding}
		}
		request.Constraints = append(request.Constraints, item)
	}
	return request
}

func BooleanRegionRefProto(ref modelcore.BooleanRegionRef) *workerv1.BooleanRegionRef {
	return &workerv1.BooleanRegionRef{BoundaryUnique: ref.BoundaryUnique, Boundary: ref.Boundary, InputDigest: ref.InputDigest, CellDigest: ref.CellDigest}
}
func (client *Client) AnalyzeBooleanRegions(ctx context.Context, id, prefix string, target, tool BodyToolInput) (*workerv1.AnalyzeBooleanRegionsResponse, error) {
	source := func(v BodyToolInput) *workerv1.BodyToolInput {
		return &workerv1.BodyToolInput{Brep: artifactProto(v.BRep), Naming: artifactProto(v.Naming), BodyId: v.BodyID, FeatureId: v.FeatureID}
	}
	return client.worker.AnalyzeBooleanRegions(ctx, &workerv1.AnalyzeBooleanRegionsRequest{RequestId: id, Target: source(target), Tool: source(tool), OutputPrefix: prefix})
}
