import { useState, useMemo } from "react";
import { Alert, Button, Checkbox, Modal, Radio, Select, Spin } from "antd";
import { useQueries, useQuery } from "@tanstack/react-query";
import { api } from "../../api/client";
import { projectionQuery, Views, usePartHead, useProjections } from "./view-scene";
import { directions, projectionLayout, projectionPaths, type Projection, type Direction } from "./projection";
import { paper, newId, type DrawingView, type Drawing } from "./model";
import { graphics, path } from "./vectors";

export function ProjectionPreview({
  model,
  close,
  place,
  busy,
  partID,
}: {
  model: Drawing;
  close: () => void;
  place: (views: DrawingView[]) => void;
  busy: boolean;
  partID?: string;
}) {
  const [query, setQuery] = useState(""),
    [selection, setSource] = useState<{ id: string; name: string; versionId: string }>();
  const firstView = model.views?.[0];
  const pinned = usePartHead(firstView?.partId ?? partID);
  const source = firstView
    ? { id: firstView.partId, name: pinned.data?.name ?? "来源零件", versionId: firstView.revisionId }
    : (selection ?? pinned.data);
  const previous = useProjections(model);
  const [shift, setShift] = useState({ x: 0, y: 0 });
  const [three, setThree] = useState(false),
    [direction, setDirection] = useState<Direction>("FRONT");
  const [scale, setScale] = useState(model.sheet.scale),
    [hidden, setHidden] = useState(true);
  const [width, height] = paper(model.sheet);
  const library = useQuery({
    enabled: !firstView,
    queryKey: ["documents", "drawing-part", query],
    queryFn: ({ signal }) => api.listDocuments({ type: "PART", query, allFolders: true, limit: 60 }, signal),
  });
  const requested: Direction[] = three ? ["FRONT", "TOP", "LEFT"] : [direction];
  const views = useQueries({
    queries: source ? requested.map((dir) => projectionQuery(source.id, source.versionId, dir)) : [],
  });
  const [first, second, third] = views.map((v) => v.data);
  const data = useMemo(() => [first, second, third].filter((v): v is Projection => !!v), [first, second, third]);
  const failure = views.find((v) => v.isError);
  const base = useMemo(() => graphics(model), [model]);
  const paths = useMemo(() => data.map(projectionPaths), [data]);
  const positions = useMemo(
    () => projectionLayout(data, model.sheet, scale, shift),
    [data, model.sheet, scale, shift],
  );
  const s = model.sheet;
  const failed = String(failure?.error);
  return (
    <Modal
      open
      width={940}
      title="零件投影预览"
      onCancel={busy ? undefined : close}
      className="drawing-projection-modal"
      footer={
        <>
          <Button disabled={busy} onClick={close}>
            关闭
          </Button>
          <Button
            type="primary"
            loading={busy}
            disabled={
              !source ||
              !!failure ||
              data.length !== requested.length ||
              (model.views?.length ?? 0) + data.length > 12
            }
            onClick={() => {
              if (!source) return;
              place(
                positions.map(({ x, y, center }, i) => ({
                  id: newId(),
                  partId: source.id,
                  revisionId: source.versionId,
                  direction: data[i].direction,
                  position: { x: x - width / 2, y: height / 2 - y },
                  origin: center,
                  scale,
                  showHidden: hidden,
                  entities: [],
                  dimensions: [],
                  constraints: [],
                  links: [],
                })),
              );
            }}
          >
            放置视图
          </Button>
        </>
      }
    >
      <div className="drawing-projection-layout">
        <section>
          <label>来源零件</label>
          <Select
            getPopupContainer={(trigger) => trigger.parentElement!}
            placeholder="搜索零件名称"
            aria-label="来源零件"
            showSearch={{ filterOption: false, onSearch: setQuery }}
            loading={library.isFetching}
            disabled={!!firstView}
            value={source ? { value: source.id, label: source.name } : undefined}
            labelInValue
            options={(library.data?.documents ?? []).map((doc) => ({ value: doc.id, label: doc.name }))}
            onChange={({ value: id }) => setSource(library.data?.documents.find((d) => d.id === id))}
          />
          {library.isError && (
            <Alert
              type="warning"
              title="零件列表加载失败"
              action={<Button onClick={() => void library.refetch()}>重试</Button>}
            />
          )}
          <label>视图布局</label>
          <Radio.Group
            value={three}
            onChange={(e) => setThree(e.target.value)}
            optionType="button"
            options={[
              { label: "单视图", value: false },
              { label: "三视图", value: true },
            ]}
          />
          {three ? (
            <small>第一角法 · 主视、俯视、左视</small>
          ) : (
            <Select
              getPopupContainer={(trigger) => trigger.parentElement!}
              aria-label="投影方向"
              value={direction}
              options={Object.entries(directions).map(([value, label]) => ({ value, label }))}
              onChange={setDirection}
            />
          )}
          <label>视图比例</label>
          <Select
            getPopupContainer={(trigger) => trigger.parentElement!}
            aria-label="视图比例"
            value={scale}
            onChange={setScale}
            options={[...new Set([5, 2, 1, 0.5, 0.2, 0.1, 0.05, 0.02, 0.01, model.sheet.scale])]
              .sort((a, b) => b - a)
              .map((value) => ({ value, label: value >= 1 ? value + " ∶ 1" : "1 ∶ " + 1 / value }))}
          />
          <label>布局偏移 · mm</label>
          <div className="offsets">
            {(["x", "y"] as const).map((k) => (
              <label key={k}>
                {k.toUpperCase()}
                <input
                  type="number"
                  step="any"
                  aria-label={"视图偏移 " + k.toUpperCase()}
                  defaultValue={0}
                  onChange={(e) => setShift({ ...shift, [k]: Number(e.target.value) })}
                />
              </label>
            ))}
          </div>
          <Checkbox checked={hidden} onChange={(e) => setHidden(e.target.checked)}>
            显示隐藏线
          </Checkbox>
          {positions.some((v) => v.overflow) && (
            <Alert showIcon type="warning" title="超出纸边的部分不会出现在 PDF 中" />
          )}
        </section>
        <div className="drawing-projection-paper">
          {failure ? (
            <Alert
              type="warning"
              title={
                failed.includes("BODY_SCOPE")
                  ? "零件中没有可投影的可见实体"
                  : failed.includes("NOT_UPDATED")
                    ? "请先修复零件中失效的特征"
                    : "无法生成投影，请检查零件状态"
              }
              action={<Button onClick={() => void failure.refetch()}>重试</Button>}
            />
          ) : !source ? (
            <span>选择零件，在图纸上预览正投影</span>
          ) : data.length !== requested.length ? (
            <Spin />
          ) : (
            <svg data-testid="part-projection" viewBox={`0 0 ${width} ${height}`}>
              <rect width={width} height={height} fill="#fff" />
              <g
                transform={`translate(${width / 2} ${height / 2}) scale(${s.scale} ${-s.scale}) translate(${-s.center.x} ${-s.center.y})`}
                opacity=".45"
              >
                {base.map(({ id, mark, layer }) => (
                  <g key={id}>
                    <path
                      fill="none"
                      stroke={layer.color}
                      strokeDasharray={layer.dashed ? `${4 / s.scale} ${2 / s.scale}` : undefined}
                      strokeWidth={layer.width / s.scale}
                      d={path(mark.strokes, (p) => p)}
                    />
                    {mark.text && (
                      <text
                        transform={`translate(${mark.text.position.x} ${mark.text.position.y}) scale(1 -1)`}
                        textAnchor="middle"
                        dominantBaseline="central"
                        fontSize={mark.text.size}
                        fill={layer.color}
                      >
                        {mark.text.value}
                      </text>
                    )}
                  </g>
                ))}
              </g>
              <g transform={`translate(${width / 2} ${height / 2}) scale(1 -1)`} opacity=".55">
                <Views root={model} projections={previous.projections} />
              </g>
              {positions.map(({ x, y, center }, i) => (
                <g
                  key={data[i].direction}
                  data-view={data[i].direction}
                  transform={`translate(${x} ${y}) scale(${scale} ${-scale}) translate(${-center.x} ${-center.y})`}
                  fill="none"
                  strokeLinecap="round"
                >
                  {hidden && (
                    <path
                      d={paths[i].hidden}
                      stroke="#74849a"
                      strokeWidth={0.25 / scale}
                      strokeDasharray={`${4 / scale} ${2 / scale}`}
                    />
                  )}
                  <path d={paths[i].visible} stroke="#1d354d" strokeWidth={0.5 / scale} />
                </g>
              ))}
            </svg>
          )}
        </div>
      </div>
      <div className="drawing-projection-note">
        {s.format} · {width} × {height} mm　最多放置 12 个视图。放置后可分别调整位置与比例。
      </div>
    </Modal>
  );
}
