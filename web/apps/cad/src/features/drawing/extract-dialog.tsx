import { Select } from "antd";
import { useMemo, useRef, useState, useLayoutEffect } from "react";
import { useVirtualizer } from "@tanstack/react-virtual";
import { CommandDialog } from "../../cad/overlay/floating-panel";
import { type Candidate } from "./suggestions";
import { type Drawing, fmt } from "./model";
import { directions } from "./projection";
import type { useDrawingSuggestions } from "./use-drawing-suggestions";

export function ExtractDialog({
  model,
  rows,
  scope,
  changeScope,
  picked,
  choose,
  busy,
  close,
  apply,
  focus,
  find,
  query,
}: {
  model: Drawing;
  rows: Candidate[];
  scope: string;
  changeScope: (id: string) => void;
  picked: Set<string>;
  choose: (s: Set<string>) => void;
  busy: boolean;
  close: () => void;
  apply: () => void;
  focus: (key?: string) => void;
  find?: { key: string };
  query: ReturnType<typeof useDrawingSuggestions>;
}) {
  const [filter, setFilter] = useState("可添加"),
    [term, setTerm] = useState(""),
    [owner, setOwner] = useState("");
  const [highlight, setHighlight] = useState<string>();
  const [active, setActive] = useState<string>();
  const scroll = useRef<HTMLDivElement>(null);
  const owners = useMemo(
    () =>
      [...new Map(rows.filter((r) => r.ownerId).map((r) => [r.ownerId, r.ownerName]))].map(
        ([value, label]) => ({ value, label }),
      ),
    [rows],
  );
  const visible = useMemo(() => {
    const word = term.trim().toLowerCase();
    return rows.filter((r) => {
      if (filter === "已选") return picked.has(r.key);
      if ((scope && scope !== r.viewId) || (owner && owner !== r.ownerId)) return false;
      if (filter === "可添加" && !r.dim) return false;
      return (
        !word ||
        [
          r.label,
          r.ownerName,
          r.prefix + fmt(r.value),
          r.expression,
          r.unit,
          r.status,
          directions[r.direction],
        ]
          .join(" ")
          .toLowerCase()
          .includes(word)
      );
    });
  }, [rows, term, owner, scope, filter, picked]);
  const list = useVirtualizer({
    count: visible.length,
    getScrollElement: () => scroll.current,
    estimateSize: () => 36,
    overscan: 5,
    getItemKey: (i) => visible[i].key,
  });
  const ready = rows.filter((r) => r.dim && picked.has(r.key));
  const overflow = ready.length + model.dimensions.length > 5000;
  const invalid = ready.length !== picked.size;
  const selected = highlight ?? active;
  const detail = rows.find((r) => r.key === selected);
  useLayoutEffect(() => {
    focus(selected);
  }, [selected, focus]);
  useLayoutEffect(() => {
    setHighlight(undefined);
    setActive(undefined);
    scroll.current?.scrollTo(0, 0);
  }, [filter, term, owner, scope]);
  useLayoutEffect(() => {
    if (!find) return;
    setFilter("全部");
    setOwner("");
    setTerm("");
    changeScope("");
  }, [find]);
  useLayoutEffect(() => {
    if (!find || filter !== "全部" || scope || term || owner) return;
    const index = visible.findIndex((r) => r.key === find.key);
    if (index >= 0) {
      list.scrollToIndex(index, { align: "center" });
      setActive(find.key);
    }
  }, [find, filter, scope, term, owner]);
  const toggle = (r: Candidate) => {
    if (busy || (!r.dim && !picked.has(r.key))) return;
    const next = new Set(picked);
    if (!next.delete(r.key)) next.add(r.key);
    choose(next);
  };
  const recommended = visible.filter((r) => r.status === "推荐" && r.dim);
  const all = !!recommended.length && recommended.every((r) => picked.has(r.key));
  return (
    <CommandDialog
      open
      id="drawing-extract"
      title="从模型提取尺寸"
      placement="left"
      width={386}
      confirmText={"添加 (" + ready.length + ")"}
      confirmLoading={busy}
      confirmDisabled={!ready.length || invalid || overflow || query.loading || query.failed}
      onConfirm={apply}
      onClose={close}
    >
      <div className="extract">
        <div className="drawing-switch" role="group" aria-label="候选状态">
          {["可添加", "已选", "全部"].map((k) => (
            <button type="button" key={k} aria-pressed={filter === k} onClick={() => setFilter(k)}>
              {k}
            </button>
          ))}
        </div>
        {filter !== "已选" && (
          <>
            <input
              type="search"
              placeholder="搜索尺寸、特征或参数"
              aria-label="搜索尺寸"
              value={term}
              onChange={(e) => setTerm(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") e.preventDefault();
              }}
            />
            <div className="extract-filters">
              <Select
                aria-label="提取范围"
                value={scope}
                onChange={changeScope}
                options={[
                  { value: "", label: "当前图页" },
                  ...(model.views ?? []).map((v, i) => ({
                    label: directions[v.direction] + "图 · " + (i + 1),
                    value: v.id,
                  })),
                ]}
              />
              <Select
                aria-label="来源"
                value={owner}
                onChange={setOwner}
                options={[{ value: "", label: "全部来源" }, ...owners]}
              />
            </div>
          </>
        )}
        <div className="extract-head">
          <input
            type="checkbox"
            aria-label="勾选筛选结果中的推荐项"
            title="勾选筛选结果中的推荐项"
            checked={all}
            disabled={busy || !recommended.length}
            onChange={() => {
              const next = new Set(picked);
              for (const r of recommended)
                if (all) next.delete(r.key);
                else next.add(r.key);
              choose(next);
            }}
          />
          <span>尺寸</span>
          <span>来源</span>
          <span>视图</span>
          <span>状态</span>
        </div>
        <div
          ref={scroll}
          className="extract-scroll"
          onScroll={() => setHighlight(undefined)}
          onMouseLeave={() => setHighlight(undefined)}
        >
          {!visible.length && (
            <div className="extract-empty">
              {query.loading ? "正在提取…" : query.failed ? "提取失败" : "无匹配项"}
            </div>
          )}
          <div style={{ height: list.getTotalSize(), position: "relative" }}>
            {list.getVirtualItems().map(({ index, start }) => {
              const r = visible[index],
                checked = picked.has(r.key);
              return (
                <button
                  className="extract-row"
                  key={r.key}
                  type="button"
                  role="checkbox"
                  aria-checked={checked}
                  aria-disabled={busy || (!r.dim && !checked)}
                  data-focus={selected === r.key}
                  data-status={r.status}
                  onMouseEnter={() => setHighlight(r.key)}
                  onFocus={(e) => {
                    if (e.currentTarget.matches(":focus-visible")) setActive(r.key);
                  }}
                  onBlur={() => setActive(undefined)}
                  onPointerDown={() => setActive(undefined)}
                  onClick={() => toggle(r)}
                  onKeyDown={(e) => {
                    if (!["ArrowDown", "ArrowUp", "End", "Home"].includes(e.key)) return;
                    e.preventDefault();
                    const i = Math.min(
                      visible.length - 1,
                      Math.max(
                        0,
                        e.key === "Home"
                          ? 0
                          : e.key === "End"
                            ? visible.length - 1
                            : index + (e.key === "ArrowDown" ? 1 : -1),
                      ),
                    );
                    list.scrollToIndex(i);
                    requestAnimationFrame(() =>
                      scroll.current?.querySelector<HTMLButtonElement>('[data-index="' + i + '"]')?.focus(),
                    );
                  }}
                  data-index={index}
                  style={{ transform: "translateY(" + start + "px)" }}
                  title={[r.label, r.reason, r.expression].filter(Boolean).join(" · ")}
                >
                  <span>{checked ? "☑" : r.dim ? "☐" : r.status === "已有" ? "✓" : "–"}</span>
                  <strong>
                    {r.unavailable ? "—" : r.prefix + fmt(r.value) + (r.unit === "mm" ? "" : r.unit)}
                  </strong>
                  <span>{r.label}</span>
                  <span>{directions[r.direction]}</span>
                  <span>{r.status === "跳过" ? "不可用" : r.status}</span>
                </button>
              );
            })}
          </div>
        </div>
        <div className="extract-detail" role="status">
          {overflow
            ? "每页最多 5000 个尺寸"
            : invalid
              ? "请在已选中移除无法放置的尺寸"
              : detail
                ? [detail.label, detail.expression, detail.reason].filter(Boolean).join(" · ")
                : ""}
        </div>
        {(query.more || query.failed) && (
          <button type="button" disabled={query.loading} onClick={query.load}>
            {query.failed ? "重试" : query.loading ? "加载中…" : "加载更多"}
          </button>
        )}
      </div>
    </CommandDialog>
  );
}
