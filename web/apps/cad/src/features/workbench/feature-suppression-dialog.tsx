import {useRef, useState} from "react";
import {CommandDialog} from "../../cad/overlay/floating-panel";
import type {DocumentView, Feature} from "../../types";
import {randomUUID} from "../../utils/random-uuid";
import {useFeatureDialogFeedback} from "./use-feature-dialog-feedback";
import {useFeaturePreview} from "./use-feature-preview";

type Props = {
    view: DocumentView;
    feature: Feature;
    digest: string;
    fromEditor?: boolean;
    onClose: () => void;
    onApply: (input: Record<string, unknown>) => Promise<unknown>;
};

const roleNames: Record<string, string> = {EDGE: "边", FACE: "面", VERTEX: "顶点", PROFILE: "轮廓"};

export function FeatureSuppressionDialog({view, feature, digest, fromEditor, onClose, onApply}: Props) {
    const version = useRef(view.document.versionId);
    const [requestId] = useState(randomUUID);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<unknown>();
    const action = feature.suppressed ? "取消抑制" : "抑制";
    const valid = version.current === view.document.versionId;
    const input = valid ? {type: "SET_FEATURE_SUPPRESSION", targetId: feature.id,
        expectedFeatureDigest: digest, suppressed: !feature.suppressed, requestId} : undefined;
    const preview = useFeaturePreview(view.document.id, view.document.versionId, input, undefined, () => {});
    useFeatureDialogFeedback(error ?? preview.failure ?? (!valid ? "模型已改变，请重新打开命令" : undefined),
        action, undefined, undefined, preview.retry);
    const result = preview.result;
    const issues = result?.suppressionIssues ?? [];
    const firstFailure = issues.find(issue => issue.status === "FAILED");

    async function apply() {
        if (!input || !result?.previewId || busy) return;
        setBusy(true);
        try {
            await onApply({...input, previewId: result.previewId});
            onClose();
        } catch (cause) {
            setError(cause);
            setBusy(false);
        }
    }

    return <CommandDialog id="feature-suppression" open title={action+" "+feature.name} size="S"
        confirmText={action} confirmLoading={busy} confirmDisabled={busy || !result?.previewId} onClose={onClose} onConfirm={apply}>
        {fromEditor && <p>此次仅保存抑制状态。</p>}
        {preview.pending && <p role="status">正在检查依赖…</p>}
        {result && (issues.length ? <ul>{issues.map(issue =>
            <li key={issue.featureId}>
                <strong>{issue.name}</strong> · {issue.status === "BLOCKED" ? "上游受阻" : issue === firstFailure ? "首个计算失败" : "计算失败"}
                {issue.inputs?.length ? " · "+issue.inputs.map(source => source.name+" "+(roleNames[source.role] ?? source.role)).join("、") : ""}
                <details><summary>诊断</summary>{issue.diagnostic}
                    {issue.inputs?.map((source,i) => source.outputSlot && <div key={i}>{source.outputSlot}</div>)}
                </details>
            </li>)}</ul> : <p>未发现下游建模特征失败。</p>)}
    </CommandDialog>;
}
