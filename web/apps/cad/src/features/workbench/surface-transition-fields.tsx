import {
  BulbOutlined,
  CheckCircleOutlined,
  CloseOutlined,
  DownOutlined,
  LoadingOutlined,
} from '@ant-design/icons';
import { Button, Segmented, Select } from 'antd';
import { useQuery } from '@tanstack/react-query';
import { useId, useState } from 'react';
import type { ReactNode } from 'react';
import { api } from '../../api/client';
import { surfaceContactFailure } from '../../cad/command/operation-failure';
import { CommandField } from '../../cad/overlay/command-form';
import type {
  DocumentView,
  Feature,
  GeometricInput,
  GeometryBoundaryControl,
  SelectionItem,
} from '../../types';
import { randomUUID } from '../../utils/random-uuid';
import { geometryInputIdentity, geometryInputName } from './geometric-feature-model';

type Order = GeometryBoundaryControl['continuity'];
const orders = [
  { label: '位置', value: 'G0' },
  { label: '相切', value: 'G1' },
  { label: '曲率', value: 'G2' },
] as const;
type Props = {
  view: DocumentView;
  feature: Feature;
  active?: string;
  focus: (id?: string) => void;
  change: (update: (f: Feature) => void) => void;
  support: (c: GeometryBoundaryControl, visual?: SelectionItem) => ReactNode;
  tension: (id: string) => ReactNode;
  highlight: (input: GeometricInput, visual?: SelectionItem) => void;
  command?: Record<string, unknown>;
  previewReady: boolean;
};
export function SurfaceTransitionFields({
  view,
  feature,
  active,
  focus,
  change,
  support,
  tension,
  highlight,
  command,
  previewReady,
}: Props) {
  const panelId = useId();
  const rows = feature.geometry!.surface!.boundaries ?? [];
  const inputs = rows.map((c) => c.boundary);
  const supports = useQuery({
    queryKey: ['surface-supports', view.document.id, view.document.versionId, inputs],
    queryFn: ({ signal }) => api.surfaceSupports(view.document.id, view.document.versionId, inputs, signal),
    enabled: rows.length > 0 && (previewReady || !!active || rows.some((c) => c.continuity !== 'G0')),
    staleTime: Infinity,
    retry: false,
  });
  const [inspect, setInspect] = useState(false);
  const options = (i: number) => supports.data?.[i] ?? [];
  const visual = (option: ReturnType<typeof options>[number]): SelectionItem | undefined => {
    const pick = option.input.selection;
    if (!pick || !option.geometryKey || !option.localId) return;
    const ownerKey = pick.selection.sourceResult
      ? view.part?.features.find((f) => f.id === pick.selection.sourceResult?.featureId)?.result?.geometryKey
      : view.part?.bodies?.find((b) => b.id === pick.selection.sourceBodyId)?.geometryKey;
    if (ownerKey !== option.geometryKey) return;
    return {
      kind: 'face',
      documentId: view.document.id,
      versionId: view.document.versionId,
      occurrencePath: '',
      geometryKey: option.geometryKey,
      topologyId: option.localId,
      id: `root:${option.geometryKey}:face:${option.localId}`,
      bodyId: pick.selection.sourceBodyId || undefined,
      result: pick.selection.sourceResult,
      displayStageFeatureId: pick.sourceFeatureId,
    };
  };
  const applicable = (c: GeometryBoundaryControl, i: number) => !!c.support || options(i).length > 0;
  const selected = rows.findIndex((c) => c.id === active),
    row = rows[selected];
  const setOrder = (c: GeometryBoundaryControl, i: number, order: Order) => {
    c.continuity = order;
    if (order === 'G0') delete c.support;
    else if (!c.support && options(i).length === 1) c.support = structuredClone(options(i)[0].input);
  };
  const bulk = (order: Order) => {
    const unresolved = rows.findIndex((c, i) => order !== 'G0' && !c.support && options(i).length > 1);
    if (unresolved >= 0) focus(rows[unresolved].id);
    change((f) =>
      f.geometry!.surface!.boundaries!.forEach((c, i) => {
        if (order === 'G0' || applicable(c, i)) setOrder(c, i, order);
      }),
    );
  };
  // Evaluate one explicit proposal using the ordinary authoritative feature preview.
  // The proposal never changes a row until the user adopts it.
  const unambiguous = new Set(
    rows.flatMap((c, i) => (options(i).length === 1 ? [geometryInputIdentity(options(i)[0].input)] : [])),
  );
  const suggested = rows.map((c, i) => {
    if (c.continuity !== 'G0') return;
    const choices = options(i).filter(
      (o) => o.input.kind !== 'PLANE' && unambiguous.has(geometryInputIdentity(o.input)),
    );
    if (choices.length === 1) return choices[0].input;
  });
  const carriers = new Set(suggested.flatMap((input) => (input ? [geometryInputIdentity(input)] : [])));
  const sameCarrier = suggested.length > 0 && suggested.every(Boolean) && carriers.size === 1;
  const suggestion = useQuery({
    queryKey: ['surface-transition-proposal', view.document.id, view.document.versionId, command, suggested],
    enabled:
      inspect &&
      previewReady &&
      !!command &&
      supports.isSuccess &&
      suggested.some(Boolean),
    queryFn: async ({ signal }) => {
      // Test curvature first only when the entire rim has one carrier. Keep
      // numerical rejection separate from transport or authorization failures.
      let order: Order = sameCarrier ? 'G2' : 'G1';
      const proposed = suggested.slice();
      for (let attempt = 0; attempt < 3 && proposed.some(Boolean); attempt++) {
        const model = structuredClone(command!.feature as Feature);
        model.geometry!.surface!.boundaries!.forEach((c, i) => {
          if (proposed[i]) {
            c.continuity = order;
            c.support = proposed[i];
          }
        });
        try {
          const response = await api.previewCommand(
            view.document.id,
            {
              ...command,
              feature: model,
              requestId: randomUUID(),
              interactionId: 'surface-transition/' + randomUUID(),
            },
            signal,
          );
          if (
            response.baseVersionId === view.document.versionId &&
            response.previewId &&
            !response.repairRequired?.length
          )
            return { order, supports: proposed };
          return null;
        } catch (error) {
          if (signal.aborted || !String((error as Error)?.message ?? error).includes('SURFACE_')) throw error;
          if (order === 'G2') {
            order = 'G1';
            continue;
          }
          // A measured corner or edge conflict identifies exactly which
          // optional transition to omit in a new, independently tested proposal.
          const conflict = surfaceContactFailure(error);
          const index = rows.findIndex((c) => c.id === conflict?.boundary);
          if (index < 0 || !proposed[index]) return null;
          proposed[index] = undefined;
        }
      }
      return null;
    },
    retry: false,
    staleTime: Infinity,
  });
  const canSuggest = suggested.some(Boolean);
  const proposal = previewReady ? suggestion.data : undefined;
  const applyProposal = () => {
    if (!proposal) return;
    change((f) => {
      for (const c of f.geometry!.surface!.boundaries!) {
        const i = rows.findIndex((row) => row.id === c.id);
        if (c.continuity === 'G0' && proposal.supports[i]) {
          c.continuity = proposal.order;
          c.support = structuredClone(proposal.supports[i]);
        }
      }
    });
    setInspect(false);
  };
  if (!rows.length) return null;
  const eligible = rows.filter(applicable);
  const summary = eligible.length ? eligible : rows;
  const current = summary.every((c) => c.continuity === summary[0].continuity)
    ? summary[0].continuity
    : 'mixed';
  return (
    <>
      <div className="surface-transition-toolbar">
        <CommandField label="整体过渡">
          <Segmented
            value={current}
            options={orders.map((o) => ({
              ...o,
              disabled: o.value !== 'G0' && (!eligible.length || supports.isFetching),
            }))}
            onChange={(v) => bulk(v as Order)}
          />
        </CommandField>
        {canSuggest && (
          <Button
            type="text"
            size="small"
            icon={<BulbOutlined />}
            aria-label="过渡建议"
            aria-expanded={inspect}
            aria-controls={panelId}
            onClick={() => setInspect((v) => !v)}
          >
            过渡建议
            <DownOutlined rotate={inspect ? 180 : 0} />
          </Button>
        )}
      </div>
      {inspect && canSuggest && (
        <section className="surface-proposal" aria-label="过渡建议" id={panelId}>
          {proposal ? (
            <>
              <div className="surface-proposal-heading">
                <CheckCircleOutlined />
                <strong>
                  {proposal.order === 'G2'
                    ? '沿支撑面曲率连续'
                    : proposal.supports.filter(Boolean).length < suggested.filter(Boolean).length
                      ? '沿相容边界相切'
                      : carriers.size === 1
                        ? '沿唯一支撑面相切'
                        : '沿相邻面相切'}
                </strong>
                <Button type="primary" size="small" aria-label="应用" onClick={applyProposal}>
                  应用
                </Button>
              </div>
              <ul className="surface-proposal-edges">
                {rows.map((c, i) => {
                  const carrier = proposal.supports[i];
                  if (!carrier) return null;
                  return (
                    <li key={c.id}>
                      <span className="surface-order">{proposal.order}</span>
                      <span title={geometryInputName(view, c.boundary)}>
                        {geometryInputName(view, c.boundary)}
                      </span>
                      <Button
                        size="small"
                        type="link"
                        title="高亮支撑"
                        onClick={() => {
                          const option = options(i).find(
                            (o) => geometryInputIdentity(o.input) === geometryInputIdentity(carrier),
                          );
                          highlight(carrier, option ? visual(option) : undefined);
                        }}
                      >
                        {geometryInputName(view, carrier)}
                      </Button>
                    </li>
                  );
                })}
              </ul>
            </>
          ) : (
            <div className="surface-proposal-status" role="status">
              {suggestion.isFetching ? (
                <>
                  <LoadingOutlined /> 正在验证过渡
                </>
              ) : suggestion.isError ? (
                <>
                  <span>未能验证过渡建议</span>
                  <Button type="link" size="small" onClick={() => suggestion.refetch()}>
                    重试
                  </Button>
                </>
              ) : previewReady ? (
                '保留位置连续'
              ) : (
                '等待几何预览'
              )}
            </div>
          )}
        </section>
      )}

      {row && (
        <div className="surface-transition-local">
          <div className="surface-transition-heading">
            <strong>{geometryInputName(view, row.boundary)}</strong>
            <Button
              type="text"
              size="small"
              icon={<CloseOutlined />}
              aria-label="收起边界过渡"
              onClick={() => focus(undefined)}
            />
          </div>
          <CommandField label={`边界 ${selected + 1} 过渡`}>
            <Segmented
              value={row.continuity}
              options={[...orders]}
              onChange={(v) =>
                change((f) => setOrder(f.geometry!.surface!.boundaries![selected], selected, v))
              }
            />
          </CommandField>
          {row.continuity !== 'G0' && (
            <>
              {options(selected).length > 1 && (
                <CommandField label="相邻面">
                  <Select
                    aria-label="相邻面"
                    placeholder="选择相邻面"
                    value={row.support ? geometryInputIdentity(row.support) : undefined}
                    options={options(selected).map((o) => ({
                      value: geometryInputIdentity(o.input),
                      label: `${geometryInputName(view, o.input)} · ${o.input.selection?.selection.creationEvidence.geometryType ?? '面'} ${o.localId ?? ''}`,
                    }))}
                    onChange={(id) => {
                      const o = options(selected).find((o) => geometryInputIdentity(o.input) === id)!;
                      change((f) => {
                        f.geometry!.surface!.boundaries![selected].support = o.input;
                      });
                      highlight(o.input, visual(o));
                    }}
                  />
                </CommandField>
              )}
              {support(
                row,
                options(selected).flatMap((o) =>
                  row.support && geometryInputIdentity(o.input) === geometryInputIdentity(row.support)
                    ? [visual(o)]
                    : [],
                )[0],
              )}
              {(feature.geometry!.kind !== 'SURFACE_FILL' || rows.length === 4) && (
                <details>
                  <summary>形状控制</summary>
                  {tension(row.id)}
                </details>
              )}
            </>
          )}
        </div>
      )}
    </>
  );
}
