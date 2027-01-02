import { useEffect, useRef } from "react";
import { AlertCircle, Check, X } from "lucide-react";

export function ToastNotice({
  text,
  error,
  onClose,
}: {
  text: string;
  error: boolean;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    ref.current?.showPopover?.();
  }, [text, error]);
  return (
    <div
      ref={ref}
      popover="manual"
      className={`toast ${error ? "toast-error" : ""}`}
      role={error ? "alert" : "status"}
    >
      {error ? <AlertCircle size={18} /> : <Check size={18} />}
      <span>{text}</span>
      <button aria-label="关闭提示" className="icon-button" onClick={onClose}>
        <X size={16} />
      </button>
    </div>
  );
}
