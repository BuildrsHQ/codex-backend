import { AlertTriangle, X } from 'lucide-react';
import { useState, useEffect } from 'react';

export function ConfirmDialog({ isOpen, onClose, onConfirm, title, message, confirmText = 'Confirm', cancelText = 'Cancel', variant = 'danger' }) {
  const [isVisible, setIsVisible] = useState(false);

  useEffect(() => {
    if (isOpen) {
      setIsVisible(true);
    } else {
      const timer = setTimeout(() => setIsVisible(false), 200);
      return () => clearTimeout(timer);
    }
  }, [isOpen]);

  if (!isOpen && !isVisible) return null;

  return (
    <div className={`fixed inset-0 z-[9999] flex items-center justify-center p-4 transition-opacity ${isOpen ? 'opacity-100' : 'opacity-0'}`} onClick={onClose}>
      <div className="absolute inset-0 bg-black/70 backdrop-blur-sm" />
      <div
        role="dialog"
        aria-modal="true"
        className={`relative bg-[#0e1420] border border-white/[0.11] rounded-lg w-full max-w-md shadow-[0_24px_60px_rgba(0,0,0,0.72)] transform transition-all ${isOpen ? 'scale-100 opacity-100' : 'scale-95 opacity-0'}`}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="p-6">
          <div className="flex items-start gap-3.5">
            <div className={`w-9 h-9 rounded-md border flex items-center justify-center flex-shrink-0 ${variant === 'danger' ? 'border-[#ff8189]/30 bg-[#ff8189]/10' : 'border-[#e5b84a]/30 bg-[#e5b84a]/10'}`}>
              <AlertTriangle className={`w-4 h-4 ${variant === 'danger' ? 'text-[#ff8189]' : 'text-[#e5b84a]'}`} />
            </div>
            <div className="flex-1 min-w-0">
              <h3 className="text-[15px] font-semibold text-[#f8fafc] mb-1">{title}</h3>
              <p className="text-[13px] text-[#94a3b8] leading-relaxed">{message}</p>
            </div>
            <button type="button" onClick={onClose} className="text-[#7c8ca1] hover:text-white p-1">
              <X className="w-4 h-4" />
            </button>
          </div>
          <div className="flex gap-2.5 justify-end mt-5 pt-4 border-t border-white/[0.07]">
            <button type="button" onClick={onClose} className="btn-workspace btn-secondary">
              {cancelText}
            </button>
            <button
              type="button"
              onClick={() => {
                onConfirm();
                onClose();
              }}
              className={`btn-workspace ${variant === 'danger' ? 'btn-danger' : 'btn-primary'}`}
            >
              {confirmText}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

export default ConfirmDialog;
