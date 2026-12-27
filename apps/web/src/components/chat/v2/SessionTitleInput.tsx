import { useGT } from "gt-react";
import { useRef, useState } from "react";

import { toastManager } from "~/components/ui/toast";

/** The directory and chat header share an edit lifetime. A remote title change
 * must not turn an untouched draft into a write on blur. */
export function SessionTitleInput({
  title,
  className,
  onFinish,
}: {
  readonly title: string;
  readonly className: string;
  readonly onFinish: (nextTitle: string | null) => void;
}) {
  const gt = useGT();
  const [initialTitle] = useState(title);
  const finished = useRef(false);

  const finish = (draft: string | null) => {
    if (finished.current) return;
    finished.current = true;
    const next = draft?.trim();
    if (next === "") {
      toastManager.add({ type: "warning", title: gt("Thread title cannot be empty") });
    }
    onFinish(next && next !== initialTitle && next !== title ? next : null);
  };

  return (
    <input
      autoFocus
      type="text"
      className={className}
      aria-label={gt("Rename session")}
      defaultValue={initialTitle}
      onFocus={(event) => event.currentTarget.select()}
      onBlur={(event) => finish(event.currentTarget.value)}
      onKeyDown={(event) => {
        if (event.key !== "Enter" && event.key !== "Escape") return;
        event.stopPropagation();
        if (event.nativeEvent.isComposing || event.keyCode === 229) return;
        event.preventDefault();
        finish(event.key === "Enter" ? event.currentTarget.value : null);
      }}
    />
  );
}
