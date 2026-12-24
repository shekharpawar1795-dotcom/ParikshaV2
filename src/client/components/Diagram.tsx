import React, { useEffect, useState } from "react";

// Use the same authenticated requests as the exam, including local demo sessions.
export default function Diagram({ api, path, attempt = "", zoom = null }) {
  const [image, setImage] = useState(""),
    [failed, setFailed] = useState(false),
    [retry, setRetry] = useState(0);
  useEffect(() => {
    let disposed = false,
      url = "";
    setImage("");
    setFailed(false);
    if (!/^\/api\/media\/(?:[a-f0-9-]{36}|[a-f0-9]{64})$/.test(path)) {
      setFailed(true);
      return;
    }
    api(
      path.slice(5) +
        (attempt ? "?attempt=" + encodeURIComponent(attempt) : ""),
    )
      .then((blob) => {
        if (disposed) return;
        url = URL.createObjectURL(blob);
        setImage(url);
      })
      .catch(() => {
        if (!disposed) setFailed(true);
      });
    return () => {
      disposed = true;
      if (url) URL.revokeObjectURL(url);
    };
  }, [api, path, attempt, retry]);
  if (failed)
    return (
      <span
        role="button"
        tabIndex={0}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.stopPropagation();
            setRetry((i) => i + 1);
          }
        }}
        onClick={(e) => {
          e.stopPropagation();
          setRetry((i) => i + 1);
        }}
      >
        Image unavailable · Retry
      </span>
    );
  if (!image) return <span role="status">Loading diagram…</span>;
  return (
    <img
      src={image}
      alt={zoom ? "Enlarge diagram" : "Uploaded diagram"}
      onError={() => setFailed(true)}
      onClick={(e) => {
        e.stopPropagation();
        zoom?.(image);
      }}
    />
  );
}
