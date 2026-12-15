import { FileImageOutlined } from "@ant-design/icons";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { memo, useEffect, useRef, useState } from "react";
import { isMockMode, previewURL } from "../api/client";
import type { DocumentSummary } from "../types";
import { thumbnailRequests, type ThumbnailImage } from "./thumbnail-resource";

function ThumbnailImageView({ document, source }: { document: DocumentSummary; source: string }) {
  const client = useQueryClient();
  const queryKey = ["document-thumbnail", document.id, source];
  const resource = useQuery({
    queryKey,
    queryFn: async ({ signal }) => {
      const previous = client.getQueryData<ThumbnailImage & { attempts: number }>(queryKey);
      const image = await thumbnailRequests.load(source, signal);
      return { ...image, attempts: image.pending ? (previous?.attempts ?? 0) + 1 : 0 };
    },
    // FOLLOW_HEAD can change Product geometry without changing its own Revision.
    // A drawing can include a second protected document. Revalidate before showing it.
    staleTime: 0, gcTime: 120_000, retry: 1,
    refetchInterval: query => {
      const image = query.state.data;
      return image?.pending ? Math.min(30_000, 750 * 2 ** Math.min(image.attempts, 6)) : false;
    },
  });
  const [image, setImage] = useState<{ blob: Blob; url: string }>();
  const blob = document.type==="DRAWING" && (resource.isError || !resource.isFetchedAfterMount || resource.data?.pending) ? undefined : resource.data?.blob;
  useEffect(() => {
    if (!blob) return;
    const url = URL.createObjectURL(blob);
    setImage({ blob, url });
    return () => URL.revokeObjectURL(url);
  }, [blob]);
  if (resource.data?.failed) return <span className="thumbnail-failed" role="img" aria-label="缩略图生成失败" title="缩略图生成失败"><FileImageOutlined/> 缩略图生成失败</span>;
  return image && blob && image.blob===blob
    ? <img decoding="async" src={image.url} alt={`${document.name} 缩略图`} onError={() => setImage(undefined)} />
    : <span className="empty-scene-preview" aria-label="空场景" />;
}

/** Query owns reusable blobs; each visible mounted view owns its object URL. */
export const DocumentThumbnail = memo(function DocumentThumbnail({ document }: { document: DocumentSummary }) {
  const host = useRef<HTMLSpanElement>(null);
  const [visible, setVisible] = useState(false);
  const source = previewURL(document.id, document.versionId);
  useEffect(() => {
    if (isMockMode || !source || !host.current) return;
    const observer = new IntersectionObserver(entries => {
      setVisible(entries.some(entry => entry.isIntersecting));
    }, { rootMargin: "160px" });
    observer.observe(host.current);
    return () => observer.disconnect();
  }, [source]);
  return <span ref={host} className="document-thumbnail">
    {visible && source ? <ThumbnailImageView key={source} document={document} source={source} /> : <span className="empty-scene-preview" aria-label="空场景" />}
  </span>;
});
