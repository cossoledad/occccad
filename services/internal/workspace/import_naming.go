package workspace

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"

	workerv1 "github.com/occccad/occccad/gen/worker/v1"
	artifactstore "github.com/occccad/occccad/internal/artifact"
	"github.com/occccad/occccad/internal/database"
	"github.com/occccad/occccad/internal/modelcore"
	"google.golang.org/protobuf/proto"
)

const importPolicy = "occccad.import.frozen-brep.v1"
const typeRepairImportNaming = "occccad://part/exchange/repair-naming"

// Source describes the original exchange object, not a display artifact.
type ImportElement struct {
	Name        string
	GeometryKey string
	Source      *ImportSource
	Evaluation  *workerv1.EvaluatePartResponse
}

type ImportSource struct {
	Elements []ImportElement `json:"-"`

	Visible              *bool                        `json:"-"`
	AppearanceBRepSHA256 string                       `json:"-"`
	Appearance           *workerv1.ExchangeAppearance `json:"-"`
	ObjectID             string                       `json:"objectId"`
	SHA256               string                       `json:"sha256"`
	Format               string                       `json:"format"`
	DefinitionID         string                       `json:"definitionId,omitempty"`
}
type importedIdentity struct {
	ID      string `json:"id"`
	Kind    string `json:"kind"`
	LocalID uint64 `json:"localId"` // valid only for BRepSHA256
}
type importDefinition struct {
	FeatureID   string             `json:"featureId"`
	ResultID    string             `json:"resultId,omitempty"`
	BodyID      string             `json:"bodyId"`
	GeometryKey string             `json:"geometryKey"`
	BRepSHA256  string             `json:"brepSha256"`
	Policy      string             `json:"policy"`
	OCCTVersion string             `json:"occtVersion"`
	Units       string             `json:"units"`
	Source      *ImportSource      `json:"source,omitempty"`
	Identities  []importedIdentity `json:"identities,omitempty"`
}

func (service *Service) allocateImportDefinition(ctx context.Context, documentID string, feature Feature, source *ImportSource) (string, error) {
	id := commandEntityID("import-definition", documentID+"/"+feature.ID+"/"+importPolicy)
	var stored []byte
	err := service.database.QueryRow(ctx, `SELECT definition FROM occccad.import_definitions WHERE id=$1`, id).Scan(&stored)
	if err == nil {
		return id, nil
	}
	if !errors.Is(err, database.ErrNoRows) {
		return "", err
	}
	var topology struct {
		Faces, Edges, Vertices, Solids int
		Domain                         string
	}
	var topologyJSON []byte
	var digest *string
	var occt string
	err = service.database.QueryRow(ctx, `SELECT a.topology_json,o.sha256,a.occt_version FROM occccad.geometry_artifacts a JOIN occccad.geometry_representations r ON r.geometry_key=a.geometry_key AND r.role='BREP' JOIN occccad.artifact_objects o ON o.id=r.object_id WHERE a.geometry_key=$1`, feature.GeometryKey).Scan(&topologyJSON, &digest, &occt)
	if err != nil {
		return "", err
	}
	if err = json.Unmarshal(topologyJSON, &topology); err != nil {
		return "", err
	}
	if topology.Faces+topology.Edges+topology.Vertices == 0 || feature.Type == "IMPORT_BODY" && (topology.Solids < 1 || topology.Faces == 0 || topology.Domain != "SOLID_SET") {
		return "", fmt.Errorf("%w: IMPORT_NAMING_REQUIRES_VALID_SOLID_DEFINITION", ErrValidation)
	}
	if digest == nil {
		return "", fmt.Errorf("IMPORT_BREP_UNAVAILABLE")
	}
	def := importDefinition{FeatureID: feature.ID, BodyID: feature.BodyID, GeometryKey: feature.GeometryKey, BRepSHA256: *digest, Policy: importPolicy, OCCTVersion: occt, Units: "mm", Source: source}
	if feature.Type == "GEOMETRY" {
		def.ResultID = "result"
		def.BodyID = ""
	}
	for _, group := range []struct {
		kind  string
		count int
	}{{"FACE", topology.Faces}, {"EDGE", topology.Edges}, {"VERTEX", topology.Vertices}} {
		for i := 1; i <= group.count; i++ {
			def.Identities = append(def.Identities, importedIdentity{ID: newID("import-topology"), Kind: group.kind, LocalID: uint64(i)})
		}
	}
	seed, err := importDefinitionSeed(def)
	if err != nil {
		return "", err
	}
	seedBytes, err := proto.Marshal(seed)
	if err != nil {
		return "", err
	}
	if service.artifacts == nil {
		return "", fmt.Errorf("ArtifactStore required")
	}
	identity, err := service.artifacts.Put(ctx, artifactstore.Kind("IMPORT_IDENTITY"), "application/vnd.occccad.import-identity.v1+protobuf", bytes.NewReader(seedBytes))
	if err != nil {
		return "", err
	}
	def.Identities = nil
	stored, err = json.Marshal(def)
	if err != nil {
		return "", err
	}
	var sourceID any
	if source != nil {
		if service.artifacts == nil {
			return "", fmt.Errorf("import source requires ArtifactStore")
		}
		object, err := service.artifacts.Get(ctx, source.ObjectID)
		if err != nil {
			return "", err
		}
		if object.SHA256 != source.SHA256 {
			return "", fmt.Errorf("%w: IMPORT_SOURCE_DIGEST_MISMATCH", ErrValidation)
		}
		sourceID = source.ObjectID
	}
	// Concurrent retries all use the winning immutable allocation; no locator-derived IDs.
	_, err = service.database.Exec(ctx, `INSERT INTO occccad.import_definitions(id,document_id,source_geometry_key,source_object_id,definition,identity_object_id) VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT(id) DO NOTHING`, id, documentID, feature.GeometryKey, sourceID, stored, identity.ID)
	return id, err
}

func (service *Service) importSeed(ctx context.Context, feature Feature) (*workerv1.ImportTopologySeed, error) {
	var raw []byte
	var objectID string
	if err := service.database.QueryRow(ctx, `SELECT definition,identity_object_id::text FROM occccad.import_definitions WHERE id=$1`, feature.ImportDefinitionID).Scan(&raw, &objectID); err != nil {
		return nil, err
	}
	var def importDefinition
	if err := json.Unmarshal(raw, &def); err != nil {
		return nil, err
	}
	if def.FeatureID != feature.ID || (feature.Type == "GEOMETRY" && (def.ResultID != "result" || def.BodyID != "")) || (feature.Type == "IMPORT_BODY" && def.ResultID != "") || def.GeometryKey != feature.GeometryKey || def.Policy != importPolicy || def.Units != "mm" {
		return nil, fmt.Errorf("%w: IMPORT_DEFINITION_MISMATCH", ErrValidation)
	}
	object, err := service.artifacts.Get(ctx, objectID)
	if err != nil {
		return nil, err
	}
	return &workerv1.ImportTopologySeed{FeatureId: feature.ID, BodyId: def.BodyID, ResultId: def.ResultID, BrepSha256: def.BRepSHA256, OcctVersion: def.OCCTVersion, PolicyId: def.Policy, IdentityArtifact: &workerv1.ArtifactReference{Backend: object.Backend, ObjectKey: object.Key, Sha256: object.SHA256, SizeBytes: uint64(object.Size), ContentType: object.ContentType}}, nil
}
func importDefinitionSeed(def importDefinition) (*workerv1.ImportTopologySeed, error) {
	seed := &workerv1.ImportTopologySeed{FeatureId: def.FeatureID, BodyId: def.BodyID, ResultId: def.ResultID, BrepSha256: def.BRepSHA256, OcctVersion: def.OCCTVersion, PolicyId: def.Policy}
	for _, entry := range def.Identities {
		kind := map[string]workerv1.PersistentTopologyType{"FACE": workerv1.PersistentTopologyType_PERSISTENT_TOPOLOGY_TYPE_FACE, "EDGE": workerv1.PersistentTopologyType_PERSISTENT_TOPOLOGY_TYPE_EDGE, "VERTEX": workerv1.PersistentTopologyType_PERSISTENT_TOPOLOGY_TYPE_VERTEX}[entry.Kind]
		if kind == 0 {
			return nil, fmt.Errorf("%w: invalid imported topology type", ErrValidation)
		}
		seed.Identities = append(seed.Identities, &workerv1.ImportedTopologyIdentity{StableId: entry.ID, TopologyType: kind, LocalId: entry.LocalID})
	}
	return seed, nil
}

func applyRepairImportNaming(modelJSON, payloadJSON json.RawMessage) (json.RawMessage, modelcore.ChangeSet, error) {
	var model PartModel
	var payload createFeaturePayload
	if err := json.Unmarshal(modelJSON, &model); err != nil {
		return nil, modelcore.ChangeSet{}, err
	}
	if err := json.Unmarshal(payloadJSON, &payload); err != nil {
		return nil, modelcore.ChangeSet{}, err
	}
	for i, before := range model.Features {
		if before.ID != payload.Feature.ID {
			continue
		}
		if before.Type != "IMPORT_BODY" || before.ImportDefinitionID != "" || payload.Feature.ImportDefinitionID == "" {
			return nil, modelcore.ChangeSet{}, fmt.Errorf("%w: import naming already exists or invalid repair", ErrValidation)
		}
		after := before
		after.ImportDefinitionID = payload.Feature.ImportDefinitionID
		model.Features[i] = after
		change, _ := modelcore.NewChange(modelcore.ChangeUpdate, modelcore.PropertyAddress{EntityID: before.ID, SlotID: "entity"}, before, after)
		raw, err := json.Marshal(model)
		return raw, modelcore.ChangeSet{Changes: []modelcore.ModelChange{change}, ImpactSeeds: []modelcore.DependencyKey{"feature:" + modelcore.DependencyKey(before.ID)}}, err
	}
	return nil, modelcore.ChangeSet{}, ErrNotFound
}

// Register all independent outputs of a definition in one revision. The first
// member uses the ordinary import path, including material and visibility.
func applyImportFeatures(raw, payload json.RawMessage) (json.RawMessage, modelcore.ChangeSet, error) {
	data, changes, err := applyCreateFeature(raw, payload)
	if err != nil {
		return nil, modelcore.ChangeSet{}, err
	}
	var input createFeaturePayload
	if err = json.Unmarshal(payload, &input); err != nil {
		return nil, modelcore.ChangeSet{}, err
	}
	if len(input.ImportedElements) == 0 {
		return data, changes, nil
	}
	var model PartModel
	if err = json.Unmarshal(data, &model); err != nil {
		return nil, modelcore.ChangeSet{}, err
	}
	for _, f := range input.ImportedElements {
		if f.Type != "GEOMETRY" || f.Geometry == nil || f.Geometry.Kind != "IMPORTED" || f.ImportDefinitionID == "" || f.BodyID != "" {
			return nil, modelcore.ChangeSet{}, fmt.Errorf("%w: invalid imported element", ErrValidation)
		}
		containers, e := referenceContainer(&model, &f.GeometricalSetID, f.ID)
		if e != nil {
			return nil, modelcore.ChangeSet{}, e
		}
		changes.Changes = append(changes.Changes, containers...)
		f.Order = len(model.Features) + 1
		model.Features = append(model.Features, f)
		change, e := modelcore.NewChange(modelcore.ChangeCreate, modelcore.PropertyAddress{EntityID: f.ID, SlotID: "entity"}, nil, featureHistoryDefinition(f))
		if e != nil {
			return nil, modelcore.ChangeSet{}, e
		}
		changes.Changes = append(changes.Changes, change)
		changes.ImpactSeeds = append(changes.ImpactSeeds, modelcore.DependencyKey("feature:"+f.ID))
	}
	data, err = json.Marshal(model)
	return data, changes, err
}
