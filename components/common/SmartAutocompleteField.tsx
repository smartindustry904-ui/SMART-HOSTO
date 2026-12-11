import React, { useState, useRef, useEffect, useMemo, useCallback } from 'react';
import {
  AutocompleteDomain,
  findInlineSuggestion,
  hydrateClinicalAutocompleteCorpus,
  recordClinicalPhrase,
} from '../../src/utils/clinicalAutocompleteEngine';
import { getActiveTenantId } from '../../src/utils/tenant';

interface BaseSmartAutocompleteProps {
  value: string;
  onValueChange: (nextValue: string) => void;
  domain?: AutocompleteDomain;
  hospitalId?: string;
  /** Disable inline ghost suggestions for specific cases */
  disableAutocomplete?: boolean;
  /** Wrapper container classes (defaults to w-full) */
  wrapperClassName?: string;
}

export type SmartAutocompleteInputProps = BaseSmartAutocompleteProps &
  Omit<React.InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange'> & {
    onChange?: React.ChangeEventHandler<HTMLInputElement>;
  };

export type SmartAutocompleteTextareaProps = BaseSmartAutocompleteProps &
  Omit<React.TextareaHTMLAttributes<HTMLTextAreaElement>, 'value' | 'onChange'> & {
    onChange?: React.ChangeEventHandler<HTMLTextAreaElement>;
  };

/**
 * IDE-style single-line text input with inline grey ghost-text autocomplete.
 * Pressing Tab (or ArrowRight at end of text) accepts and inserts the suggestion.
 */
export const SmartAutocompleteInput: React.FC<SmartAutocompleteInputProps> = ({
  value,
  onValueChange,
  onChange,
  onKeyDown,
  onBlur,
  onFocus,
  domain = 'general',
  hospitalId,
  disableAutocomplete = false,
  className = '',
  wrapperClassName = '',
  style,
  ...rest
}) => {
  const resolvedDomain: AutocompleteDomain = (domain || 'general') as AutocompleteDomain;
  const resolvedHospitalId = hospitalId || getActiveTenantId();
  const inputRef = useRef<HTMLInputElement | null>(null);
  const mirrorRef = useRef<HTMLDivElement | null>(null);
  const [isFocused, setIsFocused] = useState(false);
  const [caretAtEnd, setCaretAtEnd] = useState(true);
  const [dismissedForValue, setDismissedForValue] = useState<string | null>(null);

  useEffect(() => {
    hydrateClinicalAutocompleteCorpus(resolvedHospitalId).catch(() => {});
  }, [resolvedHospitalId]);

  const suggestion = useMemo(() => {
    if (disableAutocomplete || !isFocused || !caretAtEnd || !value) return null;
    if (dismissedForValue === value) return null;
    return findInlineSuggestion(value, resolvedDomain, resolvedHospitalId);
  }, [disableAutocomplete, isFocused, caretAtEnd, value, dismissedForValue, resolvedDomain, resolvedHospitalId]);

  const syncScroll = useCallback(() => {
    if (inputRef.current && mirrorRef.current) {
      mirrorRef.current.scrollLeft = inputRef.current.scrollLeft;
    }
  }, []);

  const updateCaretState = useCallback(() => {
    const el = inputRef.current;
    if (!el) return;
    setCaretAtEnd(
      el.selectionStart === el.value.length && el.selectionEnd === el.value.length
    );
    syncScroll();
  }, [syncScroll]);

  const acceptSuggestion = useCallback(() => {
    if (!suggestion?.suffix) return;
    const next = `${value}${suggestion.suffix}`;
    onValueChange(next);
    setDismissedForValue(null);
    requestAnimationFrame(() => {
      if (inputRef.current) {
        inputRef.current.focus();
        inputRef.current.setSelectionRange(next.length, next.length);
      }
    });
  }, [suggestion, value, onValueChange]);

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (suggestion?.suffix) {
      if (e.key === 'Tab') {
        e.preventDefault();
        acceptSuggestion();
        return;
      }
      if (e.key === 'ArrowRight' && caretAtEnd) {
        e.preventDefault();
        acceptSuggestion();
        return;
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        setDismissedForValue(value);
        return;
      }
    }
    onKeyDown?.(e);
  };

  return (
    <div className={`relative w-full ${wrapperClassName}`}>
      <input
        ref={inputRef}
        type="text"
        value={value}
        onChange={(e) => {
          setDismissedForValue(null);
          onValueChange(e.target.value);
          onChange?.(e);
          requestAnimationFrame(updateCaretState);
        }}
        onKeyDown={handleKeyDown}
        onKeyUp={updateCaretState}
        onClick={updateCaretState}
        onScroll={syncScroll}
        onFocus={(e) => {
          setIsFocused(true);
          requestAnimationFrame(updateCaretState);
          onFocus?.(e);
        }}
        onBlur={(e) => {
          setIsFocused(false);
          if (value && value.trim().length >= 8) {
            recordClinicalPhrase(resolvedHospitalId, resolvedDomain, value).catch(() => {});
          }
          onBlur?.(e);
        }}
        className={className}
        style={style}
        {...rest}
      />

      {/* Ghost-text overlay aligned identically on top of input without disturbing background */}
      {suggestion?.suffix && (
        <div
          ref={mirrorRef}
          aria-hidden="true"
          className={`pointer-events-none select-none absolute inset-0 z-10 overflow-hidden whitespace-pre flex items-center ${className}`}
          style={{
            ...style,
            background: 'transparent',
            backgroundColor: 'transparent',
            borderColor: 'transparent',
            boxShadow: 'none',
            outline: 'none',
          }}
        >
          <span className="invisible whitespace-pre">{value}</span>
          <span className="text-slate-400/75 dark:text-slate-500/80 whitespace-pre">{suggestion.suffix}</span>
        </div>
      )}

      {suggestion?.suffix && (
        <button
          type="button"
          tabIndex={-1}
          onMouseDown={(e) => {
            e.preventDefault();
            acceptSuggestion();
          }}
          className="absolute right-2 top-1/2 -translate-y-1/2 z-20 px-1.5 py-0.5 rounded-md bg-slate-100/95 hover:bg-blue-50 text-[9px] font-black text-slate-500 hover:text-blue-600 border border-slate-200/90 shadow-2xs transition-colors"
          title="Appuyez sur Tab pour accepter la suggestion"
        >
          Tab ↹
        </button>
      )}
    </div>
  );
};

/**
 * IDE-style multi-line textarea with inline grey ghost-text autocomplete.
 * Scroll-synced backdrop mirrors the typed text invisibly and displays the completion
 * suffix directly inline at the end of the cursor.
 * Tab (or ArrowRight at end of text) accepts seamlessly without interfering with dictation.
 */
export const SmartAutocompleteTextarea: React.FC<SmartAutocompleteTextareaProps> = ({
  value,
  onValueChange,
  onChange,
  onKeyDown,
  onBlur,
  onFocus,
  domain = 'general',
  hospitalId,
  disableAutocomplete = false,
  className = '',
  wrapperClassName = '',
  style,
  ...rest
}) => {
  const resolvedDomain: AutocompleteDomain = (domain || 'general') as AutocompleteDomain;
  const resolvedHospitalId = hospitalId || getActiveTenantId();
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const mirrorRef = useRef<HTMLDivElement | null>(null);
  const [isFocused, setIsFocused] = useState(false);
  const [caretAtEnd, setCaretAtEnd] = useState(true);
  const [dismissedForValue, setDismissedForValue] = useState<string | null>(null);

  useEffect(() => {
    hydrateClinicalAutocompleteCorpus(resolvedHospitalId).catch(() => {});
  }, [resolvedHospitalId]);

  const suggestion = useMemo(() => {
    if (disableAutocomplete || !isFocused || !caretAtEnd || !value) return null;
    if (dismissedForValue === value) return null;
    return findInlineSuggestion(value, resolvedDomain, resolvedHospitalId);
  }, [disableAutocomplete, isFocused, caretAtEnd, value, dismissedForValue, resolvedDomain, resolvedHospitalId]);

  const syncScroll = useCallback(() => {
    if (textareaRef.current && mirrorRef.current) {
      mirrorRef.current.scrollTop = textareaRef.current.scrollTop;
      mirrorRef.current.scrollLeft = textareaRef.current.scrollLeft;
    }
  }, []);

  const updateCaretState = useCallback(() => {
    const el = textareaRef.current;
    if (!el) return;
    setCaretAtEnd(
      el.selectionStart === el.value.length && el.selectionEnd === el.value.length
    );
    syncScroll();
  }, [syncScroll]);

  const acceptSuggestion = useCallback(() => {
    if (!suggestion?.suffix) return;
    const next = `${value}${suggestion.suffix}`;
    onValueChange(next);
    setDismissedForValue(null);
    requestAnimationFrame(() => {
      if (textareaRef.current) {
        textareaRef.current.focus();
        textareaRef.current.setSelectionRange(next.length, next.length);
        syncScroll();
      }
    });
  }, [suggestion, value, onValueChange, syncScroll]);

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (suggestion?.suffix) {
      if (e.key === 'Tab') {
        e.preventDefault();
        acceptSuggestion();
        return;
      }
      if (e.key === 'ArrowRight' && caretAtEnd) {
        e.preventDefault();
        acceptSuggestion();
        return;
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        setDismissedForValue(value);
        return;
      }
    }
    onKeyDown?.(e);
  };

  return (
    <div className={`relative w-full ${wrapperClassName}`}>
      <textarea
        ref={textareaRef}
        value={value}
        onChange={(e) => {
          setDismissedForValue(null);
          onValueChange(e.target.value);
          onChange?.(e);
          requestAnimationFrame(updateCaretState);
        }}
        onKeyDown={handleKeyDown}
        onKeyUp={updateCaretState}
        onClick={updateCaretState}
        onScroll={syncScroll}
        onFocus={(e) => {
          setIsFocused(true);
          requestAnimationFrame(updateCaretState);
          onFocus?.(e);
        }}
        onBlur={(e) => {
          setIsFocused(false);
          if (value && value.trim().length >= 8) {
            recordClinicalPhrase(resolvedHospitalId, resolvedDomain, value).catch(() => {});
          }
          onBlur?.(e);
        }}
        className={className}
        style={style}
        {...rest}
      />

      {/* Scroll-synced ghost-text overlay aligned identically on top of textarea */}
      {suggestion?.suffix && (
        <div
          ref={mirrorRef}
          aria-hidden="true"
          className={`pointer-events-none select-none absolute inset-0 z-10 overflow-hidden whitespace-pre-wrap break-words ${className}`}
          style={{
            ...style,
            background: 'transparent',
            backgroundColor: 'transparent',
            borderColor: 'transparent',
            boxShadow: 'none',
            outline: 'none',
          }}
        >
          <span className="invisible whitespace-pre-wrap break-words">{value}</span>
          <span className="text-slate-400/75 dark:text-slate-500/80 whitespace-pre-wrap break-words">{suggestion.suffix}</span>
        </div>
      )}

      {suggestion?.suffix && (
        <button
          type="button"
          tabIndex={-1}
          onMouseDown={(e) => {
            e.preventDefault();
            acceptSuggestion();
          }}
          className="absolute right-2 bottom-2 z-20 px-1.5 py-0.5 rounded-md bg-slate-100/95 hover:bg-blue-50 text-[9px] font-black text-slate-500 hover:text-blue-600 border border-slate-200/90 shadow-2xs transition-colors"
          title="Appuyez sur Tab pour accepter la suggestion"
        >
          Tab ↹
        </button>
      )}
    </div>
  );
};
