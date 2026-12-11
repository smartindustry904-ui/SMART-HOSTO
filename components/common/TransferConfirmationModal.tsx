import React from 'react';
import { AlertTriangle, ArrowRightLeft, BedDouble, Loader2, X } from 'lucide-react';
import { buildTransferConfirmationMessage } from '../../src/utils/patientAtomicity';

export interface TransferConfirmationModalProps {
  isOpen: boolean;
  patientName: string;
  currentLocationLabel: string;
  targetServiceLabel: string;
  isHospitalized?: boolean;
  isConfirming?: boolean;
  onCancel: () => void;
  onConfirm: () => void | Promise<void>;
}

export const TransferConfirmationModal: React.FC<TransferConfirmationModalProps> = ({
  isOpen,
  patientName,
  currentLocationLabel,
  targetServiceLabel,
  isHospitalized = false,
  isConfirming = false,
  onCancel,
  onConfirm,
}) => {
  if (!isOpen) return null;

  const message = buildTransferConfirmationMessage(currentLocationLabel, targetServiceLabel);

  return (
    <div className="fixed inset-0 z-[140] flex items-center justify-center p-4 bg-slate-950/70 backdrop-blur-sm animate-in fade-in duration-150">
      <div className="bg-white dark:bg-slate-900 w-full max-w-lg rounded-3xl border border-amber-300/80 dark:border-amber-500/40 shadow-2xl overflow-hidden animate-in zoom-in-95 duration-150">
        {/* Header */}
        <div className="px-6 py-4 bg-gradient-to-r from-amber-50 to-orange-50 dark:from-amber-950/50 dark:to-orange-950/40 border-b border-amber-200/80 dark:border-amber-500/20 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-2xl bg-amber-500 text-white flex items-center justify-center shadow-md shadow-amber-500/25 shrink-0">
              <AlertTriangle size={20} />
            </div>
            <div>
              <h3 className="text-sm font-black text-slate-900 dark:text-white uppercase tracking-wide">
                Confirmation de Réorientation
              </h3>
              <p className="text-xs font-bold text-amber-800 dark:text-amber-300 truncate">
                {patientName}
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={isConfirming}
            onClick={onCancel}
            className="p-2 rounded-xl text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-white/70 dark:hover:bg-slate-800 transition-colors cursor-pointer disabled:opacity-40"
          >
            <X size={18} />
          </button>
        </div>

        {/* Body */}
        <div className="p-6 space-y-4">
          {/* Visual route pill */}
          <div className="flex items-center justify-between gap-2 p-3 rounded-2xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 text-xs">
            <div className="min-w-0">
              <span className="text-[10px] font-black uppercase tracking-wider text-slate-400 block">
                Service Actuel
              </span>
              <span className="font-black text-slate-900 dark:text-white truncate block">
                {currentLocationLabel}
              </span>
            </div>
            <div className="w-8 h-8 rounded-full bg-amber-100 dark:bg-amber-900/50 text-amber-700 dark:text-amber-300 flex items-center justify-center shrink-0">
              <ArrowRightLeft size={14} />
            </div>
            <div className="min-w-0 text-right">
              <span className="text-[10px] font-black uppercase tracking-wider text-slate-400 block">
                Nouveau Service
              </span>
              <span className="font-black text-indigo-700 dark:text-indigo-300 truncate block">
                {targetServiceLabel}
              </span>
            </div>
          </div>

          <p className="text-sm leading-relaxed text-slate-700 dark:text-slate-200 font-medium">
            {message}
          </p>

          {isHospitalized && (
            <div className="flex items-start gap-2.5 p-3 rounded-2xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-500/30 text-xs text-rose-800 dark:text-rose-200 font-semibold">
              <BedDouble size={16} className="shrink-0 mt-0.5 text-rose-600 dark:text-rose-400" />
              <span>
                Les frais de séjour cumulés jusqu'à l'heure du transfert seront automatiquement clôturés et conservés à la Caisse, et le lit sera immédiatement remis à l'état <strong>LIBRE</strong>.
              </span>
            </div>
          )}
        </div>

        {/* Actions */}
        <div className="px-6 py-4 bg-slate-50 dark:bg-slate-800/60 border-t border-slate-200 dark:border-slate-700 flex items-center justify-end gap-2.5">
          <button
            type="button"
            disabled={isConfirming}
            onClick={onCancel}
            className="px-4 py-2.5 rounded-xl bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-600 text-slate-700 dark:text-slate-200 font-bold text-xs hover:bg-slate-100 dark:hover:bg-slate-700 transition-colors cursor-pointer disabled:opacity-50"
          >
            Annuler
          </button>
          <button
            type="button"
            disabled={isConfirming}
            onClick={onConfirm}
            className="px-5 py-2.5 rounded-xl bg-amber-600 hover:bg-amber-700 text-white font-black text-xs uppercase tracking-wider shadow-lg shadow-amber-600/25 flex items-center gap-2 transition-all cursor-pointer disabled:opacity-50"
          >
            {isConfirming ? (
              <>
                <Loader2 size={14} className="animate-spin" />
                <span>Transfert en cours...</span>
              </>
            ) : (
              <span>Confirmer le transfert</span>
            )}
          </button>
        </div>
      </div>
    </div>
  );
};

export default TransferConfirmationModal;
