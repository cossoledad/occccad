import type {Feature} from "../../types";

export function featureSuppressionCommand(feature: Feature, digest: string, versionId: string) {
    return {type: "SET_FEATURE_SUPPRESSION", targetId: feature.id, expectedFeatureDigest: digest,
        versionId, suppressed: !feature.suppressed};
}
