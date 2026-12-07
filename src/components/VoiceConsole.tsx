import { useState } from 'react';
import { Mic, MicOff, Send, Volume2, VolumeX } from 'lucide-react';
import { PendingConfirmation, VoiceLogEntry } from '../types/audio';

interface VoiceConsoleProps {
  isMicActive: boolean;
  onToggleMic: () => void;
  speechSupported: boolean;
  interimTranscript: string;
  voiceLogs: VoiceLogEntry[];
  pendingConfirmation: PendingConfirmation | null;
  ttsEnabled: boolean;
  onToggleTts: () => void;
  onSubmitVoiceText: (text: string) => void;
  onConfirmErase: (confirmed: boolean) => void;
  localVoices: SpeechSynthesisVoice[];
  selectedVoiceUri: string | null;
  onSelectVoiceUri: (uri: string | null) => void;
}

const EXAMPLE_COMMANDS = [
  'NEW PLAYLIST [Song 1] THEN [Song 2] THEN ...',
  'SAVE PLAYLIST',
  'PLAY 1',
  'SKIP FORWARD 30',
  'REWIND 15',
  'SPEED 1.5',
  'BOOKMARK',
  'SLEEP TIMER 30',
  'ERASE PLAYLIST',
];

export function VoiceConsole({
  isMicActive,
  onToggleMic,
  speechSupported,
  interimTranscript,
  voiceLogs,
  pendingConfirmation,
  ttsEnabled,
  onToggleTts,
  onSubmitVoiceText,
  onConfirmErase,
  localVoices,
  selectedVoiceUri,
  onSelectVoiceUri,
}: VoiceConsoleProps) {
  const [manualCommand, setManualCommand] = useState('');

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!manualCommand.trim()) return;
    onSubmitVoiceText(manualCommand.trim());
    setManualCommand('');
  };

  return (
    <section className="space-y-4">
      {/* Primary Mic Activation Control */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <button
          type="button"
          onClick={onToggleMic}
          className={`flex-1 min-w-[220px] min-h-[52px] px-5 py-3 rounded-xl font-medium text-sm flex items-center justify-center gap-3 transition-all whitespace-nowrap ${
            isMicActive
              ? 'bg-amber-500 text-zinc-950 shadow-lg shadow-amber-500/20'
              : 'bg-[#181B20] hover:bg-[#20242B] text-zinc-100 border border-white/10'
          }`}
        >
          {isMicActive ? (
            <>
              <Mic className="w-5 h-5 shrink-0" />
              <span>Mic Active · Listening for Command</span>
            </>
          ) : (
            <>
              <MicOff className="w-5 h-5 shrink-0 text-amber-400" />
              <span>Tap to Enable Voice Mic</span>
            </>
          )}
        </button>

        <button
          type="button"
          onClick={onToggleTts}
          aria-label={ttsEnabled ? 'Mute resident TTS voice' : 'Enable resident TTS voice'}
          className="min-h-[52px] px-4 rounded-xl bg-[#14161A] hover:bg-[#1B1E24] border border-white/10 text-zinc-200 flex items-center gap-2 text-xs font-medium transition-colors whitespace-nowrap"
        >
          {ttsEnabled ? (
            <>
              <Volume2 className="w-4 h-4 text-amber-400" />
              <span>Device TTS On</span>
            </>
          ) : (
            <>
              <VolumeX className="w-4 h-4 text-zinc-500" />
              <span>Device TTS Muted</span>
            </>
          )}
        </button>
      </div>

      {/* Status & Live Speech Transcript */}
      <div className="rounded-xl bg-[#111317] border border-white/8 p-3.5 space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-zinc-400">
          <span>
            {isMicActive
              ? speechSupported
                ? 'On-device listener active (stutter & pause tolerant) · Play commands start immediately'
                : 'Mic listening · Browser speech API unavailable, use text command input'
              : 'Mic is off · Ready for playback'}
          </span>
          <span className="font-mono text-[11px] text-zinc-500">
            Fuzzy Edge NLP · No Cloud Voice
          </span>
        </div>

        {interimTranscript && (
          <p className="text-sm text-amber-300 font-medium">
            “{interimTranscript}”
          </p>
        )}

        {/* Confirmation Gate for ERASE PLAYLIST */}
        {pendingConfirmation && (
          <div className="rounded-lg bg-amber-500/10 border border-amber-500/35 p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <p className="text-sm font-semibold text-amber-200">
                Are you sure you want to erase {pendingConfirmation.label}?
              </p>
              <p className="text-xs text-amber-200/75 mt-0.5">
                Say “YES” to erase or “NO” to rescind the command.
              </p>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => onConfirmErase(true)}
                className="min-h-[44px] px-4 py-2 rounded-lg bg-rose-600 hover:bg-rose-500 text-white text-xs font-semibold transition-colors whitespace-nowrap"
              >
                Yes, Erase
              </button>
              <button
                type="button"
                onClick={() => onConfirmErase(false)}
                className="min-h-[44px] px-4 py-2 rounded-lg bg-white/10 hover:bg-white/15 text-zinc-100 text-xs font-medium transition-colors whitespace-nowrap"
              >
                No, Rescind
              </button>
            </div>
          </div>
        )}

        {/* Spoken Command Input (works seamlessly when mic is on, or auto-gates if clicked) */}
        <form onSubmit={handleSubmit} className="flex items-center gap-2 pt-1">
          <input
            type="text"
            value={manualCommand}
            onChange={(e) => setManualCommand(e.target.value)}
            placeholder={
              isMicActive
                ? 'Speak or type e.g. NEW PLAYLIST [Song 1] THEN [Song 2] THEN ...'
                : 'Enable Mic above or enter a voice command...'
            }
            className="flex-1 h-11 px-3 rounded-lg bg-[#0B0C0E] border border-white/10 text-sm text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:border-amber-500"
          />
          <button
            type="submit"
            aria-label="Send voice command"
            className="min-h-[44px] min-w-[44px] px-3.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-zinc-950 font-medium text-xs flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap"
          >
            <Send className="w-4 h-4" />
            <span className="hidden sm:inline">Send</span>
          </button>
        </form>

        {/* Quick-tap Command Examples */}
        <div className="pt-1 flex flex-wrap gap-1.5">
          {EXAMPLE_COMMANDS.map((cmd) => (
            <button
              key={cmd}
              type="button"
              onClick={() => {
                if (cmd.includes('[')) {
                  setManualCommand(cmd);
                } else {
                  onSubmitVoiceText(cmd);
                }
              }}
              className="min-h-[36px] px-2.5 py-1 rounded-md bg-white/5 hover:bg-white/10 text-left text-[11px] font-mono text-zinc-300 transition-colors"
            >
              {cmd}
            </button>
          ))}
        </div>
      </div>

      {/* Resident TTS Voice Selector & Recent Dialogue */}
      <div className="space-y-2.5">
        {localVoices.length > 0 && (
          <div className="flex items-center justify-between gap-3">
            <label htmlFor="tts-voice-select" className="text-xs text-zinc-400 whitespace-nowrap">
              Android Resident TTS Voice
            </label>
            <select
              id="tts-voice-select"
              value={selectedVoiceUri ?? ''}
              onChange={(e) => onSelectVoiceUri(e.target.value || null)}
              className="max-w-[240px] h-9 px-2.5 rounded-lg bg-[#14161A] border border-white/10 text-xs text-zinc-200 focus:outline-none focus:border-amber-500"
            >
              <option value="">System Default (On-Device)</option>
              {localVoices.slice(0, 12).map((v) => (
                <option key={v.voiceURI} value={v.voiceURI}>
                  {v.name} {v.localService ? '(Local)' : ''}
                </option>
              ))}
            </select>
          </div>
        )}

        {voiceLogs.length > 0 && (
          <div className="space-y-1.5 max-h-40 overflow-y-auto pr-1">
            {voiceLogs.slice(0, 6).map((entry) => (
              <div
                key={entry.id}
                className="text-xs flex items-baseline gap-2 py-1 border-b border-white/5 last:border-0"
              >
                <span
                  className={`font-mono text-[11px] shrink-0 ${
                    entry.speaker === 'user' ? 'text-zinc-400' : 'text-amber-400'
                  }`}
                >
                  {entry.speaker === 'user' ? 'YOU' : 'APOLLO'}
                </span>
                <span className="text-zinc-200 flex-1">{entry.text}</span>
              </div>
            ))}
          </div>
        )}
      </div>
    </section>
  );
}
