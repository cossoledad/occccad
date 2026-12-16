import { useInfiniteQuery } from "@tanstack/react-query";
import { useMemo } from "react";
import { api } from "../../api/client";
import type { Drawing } from "./model";
import type { Projection, Direction } from "./projection";

export function useDrawingSuggestions(
  page: Drawing,
  projections: Map<Direction, Projection>,
  enabled: boolean,
) {
  const first = page.views?.[0];
  const dirs = [...new Set(page.views?.map((v) => v.direction))];
  const query = useInfiniteQuery({
    queryKey: ["drawing-suggestions", first?.partId, first?.revisionId, dirs],
    enabled: enabled && !!first,
    initialPageParam: dirs.map((direction) => ({ direction, offset: 0 })),
    queryFn: ({ signal, pageParam }) =>
      Promise.all(
        pageParam.map(async ({ direction, offset }) => {
          const p = await api.drawingSuggestions(first!.partId, first!.revisionId, direction, offset, signal);
          if (p.direction !== direction || p.revisionId !== first!.revisionId)
            throw new Error("候选版本不匹配");
          return { ...p, offset };
        }),
      ),
    getNextPageParam: (batch) => {
      const next = batch.flatMap((p) => {
        const offset = p.offset + (p.items?.length ?? 0);
        return offset < p.total ? [{ direction: p.direction, offset }] : [];
      });
      return next.length ? next : undefined;
    },
    staleTime: Infinity,
    gcTime: 0,
    retry: false,
  });
  const data = useMemo(() => {
    const result = new Map<Direction, Projection>();
    if (enabled)
      for (const batch of query.data?.pages ?? [])
        for (const page of batch) {
          const p = projections.get(page.direction);
          if (!p) continue;
          let entry = result.get(page.direction);
          if (!entry) {
            entry = { ...p, suggestions: [] };
            result.set(page.direction, entry);
          }
          entry.suggestions!.push(...(page.items ?? []));
        }
    return result;
  }, [enabled, query.data, projections]);
  return {
    data,
    loading: query.isFetching,
    more: query.hasNextPage,
    failed: query.isError,
    load: () => void (query.isError && !query.isFetchNextPageError ? query.refetch() : query.fetchNextPage()),
  };
}
