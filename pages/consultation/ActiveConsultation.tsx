
import React, { useState } from 'react';
import { Save, FileText, Send, Hospital, CreditCard, Mic, MicOff, Check, Loader2 } from 'lucide-react';
import ConsultationActive from '../tools/ConsultationActive';

interface ActiveConsultationProps {
  activePatient: any;
  user: any;
  paymentRequests: any[];
  setPaymentRequests: React.Dispatch<React.SetStateAction<any[]>>;
  onSave: (data: any) => void;
  onCloturer: (data: any) => void;
  onGenerateObservation: () => void;
  onSendPrescription: (data: any) => void;
  onSendExams: (data: any) => void;
  onHospitalize: () => void;
  onClose: () => void;
  isSaving?: boolean;
  isCurrentlyHospitalized?: boolean;
  simplifiedMode?: boolean;
  onChangeSimplifiedMode?: (next: boolean) => void;
}

const ActiveConsultation: React.FC<ActiveConsultationProps> = ({ 
  activePatient, 
  user, 
  paymentRequests,
  setPaymentRequests,
  onSave, 
  onCloturer,
  onGenerateObservation, 
  onSendPrescription, 
  onSendExams, 
  onHospitalize,
  onClose,
  isSaving,
  isCurrentlyHospitalized,
  simplifiedMode = false,
  onChangeSimplifiedMode,
}) => {
  return (
    <div className="flex flex-col h-full animate-in fade-in duration-300">
      {/* Main Workspace Area */}
      <div className="flex-1 rounded-2xl border border-slate-200/80 dark:border-slate-800 overflow-hidden shadow-xs flex flex-col bg-white dark:bg-slate-900/90 relative">
        <div className="flex-1 overflow-y-auto p-3 sm:p-5 custom-scrollbar">
            <ConsultationActive 
            patient={activePatient} 
            user={user} 
            onSave={onSave}
            isSaving={isSaving}
            onCloturer={onCloturer}
            onSendPrescription={onSendPrescription}
            onSendExams={onSendExams}
            onHospitalize={onHospitalize}
            onClose={onClose}
            isCurrentlyHospitalized={isCurrentlyHospitalized}
            paymentRequests={paymentRequests}
            setPaymentRequests={setPaymentRequests}
            simplifiedMode={simplifiedMode}
            onChangeSimplifiedMode={onChangeSimplifiedMode}
          />
        </div>
      </div>
    </div>
  );
};

export default ActiveConsultation;
