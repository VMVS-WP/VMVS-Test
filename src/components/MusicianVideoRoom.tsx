import { useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  Camera,
  Check,
  Copy,
  Download,
  FileText,
  Mic,
  MicOff,
  Music,
  PenTool,
  Send,
  Sliders,
  Sparkles,
  Square,
  Video,
  VideoOff,
} from 'lucide-react';
import type {
  AuthUser,
  LessonArchive,
  WhiteboardNotationItem,
  WhiteboardSnapshot,
} from '../types.ts';
import { playPianoNote } from '../utils/pianoAudio.ts';
import { downloadLessonNotesPackage } from '../utils/lessonPackage.ts';
import { resolveWsUrl, safeFetchJson } from '../utils/apiClient.ts';
import { isFirebaseSessionToken } from '../utils/firebaseAuthService.ts';
import {
  EXTERNAL_VIDEO_PERMISSION_HINT,
  getVideoProviderLabel,
  isSafeExternalHttpsUrl,
  parseAndValidateVideoUrl,
} from '../utils/videoLinks.ts';
import {
  createVirtualStudioBackgroundProcessor,
  type VirtualStudioProcessor,
} from '../utils/virtualStudioBg.ts';
import { MusicWhiteboard } from './MusicWhiteboard.tsx';
import { PianoKeyboard } from './PianoKeyboard.tsx';

interface MusicianVideoRoomProps {
  roomId: string;
  token?: string | null;
  user: AuthUser | null;
  onExit: () => void;
}

interface ChatMsg {
  sender: string;
  text: string;
  time: string;
}

export function MusicianVideoRoom({ roomId, token, user, onExit }: MusicianVideoRoomProps) {
  const [roomInfo, setRoomInfo] = useState<{
    serviceName: string;
    teacherName: string;
    studentDisplay: string;
    date: string;
    startTime: string;
  } | null>(null);

  const [archive, setArchive] = useState<LessonArchive | null>(null);
  const [studentDraftNotes, setStudentDraftNotes] = useState('');
  const [notesSaveStatus, setNotesSaveStatus] = useState('');

  const [musicianSound, setMusicianSound] = useState(true);
  const [micMuted, setMicMuted] = useState(false);
  const [camMuted, setCamMuted] = useState(false);

  const userRole = user?.role || 'student';
  const isTeacher = userRole === 'teacher' || userRole === 'owner' || userRole === 'admin';
  const isPreviewMode = !user || roomId.toLowerCase().includes('demo') || roomId.toLowerCase().includes('preview');
  const hasPaidLesson = Boolean(
    isTeacher ||
      archive?.bookingId ||
      (user?.prepaidCredits && user.prepaidCredits.some((c) => c.remainingCount > 0))
  );

  // Teacher black-brick music studio virtual background enabled automatically for teachers
  const [virtualBgEnabled, setVirtualBgEnabled] = useState(isTeacher);
  const [wallCalibrated, setWallCalibrated] = useState(false);

  // Instrument / Whiteboard workspace modes
  const [workspaceMode, setWorkspaceMode] = useState<'both' | 'piano' | 'whiteboard' | 'hidden'>('both');
  const [enlargeWhiteboard, setEnlargeWhiteboard] = useState(false);

  // Whiteboard live synced state
  const [wbStaffMode, setWbStaffMode] = useState<'treble' | 'grand'>('treble');
  const [wbKeySignature, setWbKeySignature] = useState('C');
  const [wbItems, setWbItems] = useState<WhiteboardNotationItem[]>([]);
  const [studentCanEditWb, setStudentCanEditWb] = useState(false);

  const [peerConnected, setPeerConnected] = useState(false);
  const [peerName, setPeerName] = useState('');
  const [audioLevel, setAudioLevel] = useState(0);
  const [remoteHighlightMidi, setRemoteHighlightMidi] = useState<number | null>(null);
  const [mediaError, setMediaError] = useState('');
  const [copied, setCopied] = useState(false);

  // Live chat & cues
  const [chatMessages, setChatMessages] = useState<ChatMsg[]>([]);
  const [chatInput, setChatInput] = useState('');

  // Teacher remark & lesson-end download invite
  const [remarkInput, setRemarkInput] = useState('');
  const [remarkStatus, setRemarkStatus] = useState('');
  const [endLessonBanner, setEndLessonBanner] = useState(false);

  // Recording states (auto-starts on real lessons; manual fallback preserved)
  const [isRecordingLocal, setIsRecordingLocal] = useState(false);
  const [recordingOwnerLabel, setRecordingOwnerLabel] = useState<'student' | 'teacher' | 'studio' | null>(null);
  const [recordingNoticeBanner, setRecordingNoticeBanner] = useState(false);
  const [externalLinkInput, setExternalLinkInput] = useState('');
  const [externalLinkMsg, setExternalLinkMsg] = useState('');
  const [externalLinkErr, setExternalLinkErr] = useState('');
  const [savingExternalLink, setSavingExternalLink] = useState(false);
  const [teacherApprovalRequest, setTeacherApprovalRequest] = useState<{ from: string; reason: string } | null>(null);
  const [recordingStatusMsg, setRecordingStatusMsg] = useState('');
  const autoRecordStartedRef = useRef(false);
  const announcedRecordingRef = useRef(false);

  // AI Meeting Transcription & Full Written Notes
  const [isAiProcessing, setIsAiProcessing] = useState(false);
  const [aiError, setAiError] = useState('');
  const [liveCaptions, setLiveCaptions] = useState<string[]>([]);

  const localVideoRef = useRef<HTMLVideoElement | null>(null);
  const remoteVideoRef = useRef<HTMLVideoElement | null>(null);
  const rawStreamRef = useRef<MediaStream | null>(null);
  const outgoingStreamRef = useRef<MediaStream | null>(null);
  const bgProcessorRef = useRef<VirtualStudioProcessor | null>(null);
  const pcRef = useRef<RTCPeerConnection | null>(null);
  const wsRef = useRef<WebSocket | null>(null);
  const meterRafRef = useRef<number | null>(null);

  // Video & audio recording refs
  const videoRecorderRef = useRef<MediaRecorder | null>(null);
  const videoChunksRef = useRef<BlobPart[]>([]);
  const videoCanvasStopRef = useRef<(() => void) | null>(null);

  const aiAudioRecorderRef = useRef<MediaRecorder | null>(null);
  const aiAudioChunksRef = useRef<BlobPart[]>([]);
  const aiAudioMimeRef = useRef<string>('audio/webm');

  const displayName = user?.displayName || 'Vocalist Guest';

  const loadArchive = async () => {
    if (isFirebaseSessionToken(token)) return;
    try {
      const data = await safeFetchJson<{ archive?: LessonArchive }>(
        `/api/studio/room/${encodeURIComponent(roomId)}/archive`
      );
      if (data.archive) {
        setArchive(data.archive);
        setStudentDraftNotes((prev) => prev || data.archive?.studentNotes || '');
      }
    } catch {
      // ignore initial archive error on static host or fresh room
    }
  };

  useEffect(() => {
    if (!isFirebaseSessionToken(token)) {
      safeFetchJson<{
        serviceName: string;
        teacherName: string;
        studentDisplay: string;
        date: string;
        startTime: string;
      }>(`/api/studio/room/${encodeURIComponent(roomId)}`)
        .then(setRoomInfo)
        .catch(() => {});
    }
    void loadArchive();
  }, [roomId, token]);

  useEffect(() => {
    if (isTeacher) {
      setVirtualBgEnabled(true);
    }
  }, [isTeacher]);

  useEffect(() => {
    let active = true;

    const setupRoom = async () => {
      try {
        const rawStream = await navigator.mediaDevices.getUserMedia({
          video: { width: { ideal: 1280 }, height: { ideal: 720 } },
          audio: musicianSound
            ? {
                echoCancellation: false,
                noiseSuppression: false,
                autoGainControl: false,
                sampleRate: 48000,
                channelCount: 2,
              }
            : {
                echoCancellation: true,
                noiseSuppression: true,
                autoGainControl: true,
              },
        });
        if (!active) {
          rawStream.getTracks().forEach((t) => t.stop());
          return;
        }
        rawStreamRef.current = rawStream;

        const processor = createVirtualStudioBackgroundProcessor(rawStream, virtualBgEnabled);
        bgProcessorRef.current = processor;
        const activeOutgoingStream = virtualBgEnabled ? processor.outputStream : rawStream;
        outgoingStreamRef.current = activeOutgoingStream;

        if (localVideoRef.current) {
          localVideoRef.current.srcObject = activeOutgoingStream;
        }

        // Start passive meeting audio recorder for Gemini AI transcription
        try {
          const audioOnlyStream = new MediaStream(rawStream.getAudioTracks());
          const preferredMime = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
            ? 'audio/webm;codecs=opus'
            : MediaRecorder.isTypeSupported('audio/webm')
              ? 'audio/webm'
              : '';
          const audioRec = preferredMime
            ? new MediaRecorder(audioOnlyStream, { mimeType: preferredMime })
            : new MediaRecorder(audioOnlyStream);
          aiAudioMimeRef.current = audioRec.mimeType || 'audio/webm';
          audioRec.ondataavailable = (ev) => {
            if (ev.data.size > 0) aiAudioChunksRef.current.push(ev.data);
          };
          audioRec.start(4000);
          aiAudioRecorderRef.current = audioRec;
        } catch {
          // Audio MediaRecorder unavailable in this browser; text cues & speech captions still work
        }

        // Real-time input audio level meter
        const audioCtx = new AudioContext();
        const src = audioCtx.createMediaStreamSource(rawStream);
        const analyser = audioCtx.createAnalyser();
        analyser.fftSize = 256;
        src.connect(analyser);
        const data = new Uint8Array(analyser.frequencyBinCount);
        const updateMeter = () => {
          if (!active) {
            void audioCtx.close();
            return;
          }
          analyser.getByteTimeDomainData(data);
          let peak = 0;
          for (let i = 0; i < data.length; i++) {
            const v = Math.abs((data[i] - 128) / 128);
            if (v > peak) peak = v;
          }
          setAudioLevel(Math.min(100, Math.round(peak * 180)));
          meterRafRef.current = requestAnimationFrame(updateMeter);
        };
        meterRafRef.current = requestAnimationFrame(updateMeter);

        const pc = new RTCPeerConnection({
          iceServers: [{ urls: 'stun:stun.l.google.com:19302' }],
        });
        pcRef.current = pc;

        activeOutgoingStream.getTracks().forEach((track) => pc.addTrack(track, activeOutgoingStream));

        pc.ontrack = (ev) => {
          if (remoteVideoRef.current && ev.streams[0]) {
            remoteVideoRef.current.srcObject = ev.streams[0];
            setPeerConnected(true);
          }
        };

        // Auto-start local-computer recording announcement removed from server upload flow (users may record directly to their own computer anytime)
        void active;

        if (!isFirebaseSessionToken(token)) {
          const ws = new WebSocket(resolveWsUrl('/ws'));
          wsRef.current = ws;

          pc.onicecandidate = (ev) => {
            if (ev.candidate && ws.readyState === WebSocket.OPEN) {
              ws.send(JSON.stringify({ type: 'ice-candidate', payload: ev.candidate }));
            }
          };

          ws.onopen = () => {
            ws.send(
              JSON.stringify({
                type: 'join-room',
                roomId,
                displayName,
                role: userRole,
              })
            );
          };

          ws.onmessage = async (ev) => {
            const msg = JSON.parse(ev.data);
            if (msg.type === 'peer-joined') {
              setPeerName(msg.displayName || 'Participant');
              const offer = await pc.createOffer();
              await pc.setLocalDescription(offer);
              ws.send(JSON.stringify({ type: 'offer', payload: offer }));
            } else if (msg.type === 'offer') {
              setPeerName(msg.sender || 'Participant');
              await pc.setRemoteDescription(new RTCSessionDescription(msg.payload));
              const answer = await pc.createAnswer();
              await pc.setLocalDescription(answer);
              ws.send(JSON.stringify({ type: 'answer', payload: answer }));
            } else if (msg.type === 'answer') {
              await pc.setRemoteDescription(new RTCSessionDescription(msg.payload));
            } else if (msg.type === 'ice-candidate') {
              try {
                await pc.addIceCandidate(new RTCIceCandidate(msg.payload));
              } catch {
                // ignore late candidate
              }
            } else if (msg.type === 'peer-left') {
              setPeerConnected(false);
              setPeerName('');
            } else if (msg.type === 'studio-chat') {
              const txt = String(msg.payload?.text || '');
              setChatMessages((prev) => [
                ...prev,
                {
                  sender: msg.sender || 'Participant',
                  text: txt,
                  time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
                },
              ]);
            } else if (msg.type === 'piano-note') {
              const midi = Number(msg.payload?.midi);
              if (!Number.isNaN(midi)) {
                playPianoNote(midi, 0.9, 0, 0.28);
                setRemoteHighlightMidi(midi);
                setTimeout(() => setRemoteHighlightMidi(null), 350);
              }
            } else if (msg.type === 'whiteboard-sync' && msg.payload) {
              if (msg.payload.staffMode) setWbStaffMode(msg.payload.staffMode);
              if (msg.payload.keySignature) setWbKeySignature(msg.payload.keySignature);
              if (Array.isArray(msg.payload.items)) setWbItems(msg.payload.items);
            } else if (msg.type === 'whiteboard-permission' && msg.payload) {
              setStudentCanEditWb(Boolean(msg.payload.allowed));
            } else if (msg.type === 'lesson:archive-updated' && msg.roomId === roomId && msg.archive) {
              setArchive(msg.archive);
            } else if (msg.type === 'lesson-remark' && msg.payload) {
              void loadArchive();
            } else if (msg.type === 'lesson-ended-invite') {
              void loadArchive();
              setEndLessonBanner(true);
            } else if (msg.type === 'record-fallback-request' && isTeacher) {
              setTeacherApprovalRequest({
                from: msg.sender || 'Student',
                reason: String(msg.payload?.reason || 'Student local computer unavailable for recording.'),
              });
            } else if (msg.type === 'record-fallback-response' && !isTeacher) {
              if (msg.payload?.approved) {
                setRecordingStatusMsg('Teacher approved and started local fallback recording on teacher computer.');
              } else {
                setRecordingStatusMsg('Teacher declined fallback local recording.');
              }
            }
          };
        }
      } catch {
        setMediaError(
          'Camera/microphone permission is needed for live video lessons. You can still use the shared 88-key piano, music staff whiteboard, notes, and chat.'
        );
      }
    };

    void setupRoom();

    return () => {
      active = false;
      if (meterRafRef.current) cancelAnimationFrame(meterRafRef.current);
      if (aiAudioRecorderRef.current && aiAudioRecorderRef.current.state !== 'inactive') {
        aiAudioRecorderRef.current.stop();
      }
      bgProcessorRef.current?.stop();
      rawStreamRef.current?.getTracks().forEach((t) => t.stop());
      pcRef.current?.close();
      wsRef.current?.close();
    };
  }, [roomId, musicianSound, isTeacher]);

  // Live toggle for black-brick studio virtual background (automatic for teachers, optional for students)
  useEffect(() => {
    if (!bgProcessorRef.current) return;
    bgProcessorRef.current.setEnabled(virtualBgEnabled);
    const desiredTrack = virtualBgEnabled
      ? bgProcessorRef.current.outputStream.getVideoTracks()[0]
      : rawStreamRef.current?.getVideoTracks()[0];
    if (desiredTrack && pcRef.current) {
      const sender = pcRef.current.getSenders().find((s) => s.track?.kind === 'video');
      if (sender) {
        void sender.replaceTrack(desiredTrack);
      }
    }
    if (localVideoRef.current && desiredTrack) {
      localVideoRef.current.srcObject = virtualBgEnabled
        ? bgProcessorRef.current.outputStream
        : rawStreamRef.current;
    }
  }, [virtualBgEnabled]);

  // Optional Web Speech live captions to enrich Gemini AI meeting notes
  useEffect(() => {
    const SpeechRec =
      (window as unknown as { SpeechRecognition?: new () => unknown; webkitSpeechRecognition?: new () => unknown })
        .SpeechRecognition ||
      (window as unknown as { webkitSpeechRecognition?: new () => unknown }).webkitSpeechRecognition;
    if (!SpeechRec) return;

    let stopped = false;
    try {
      const recognition = new SpeechRec() as {
        continuous: boolean;
        interimResults: boolean;
        lang: string;
        onresult: ((ev: { results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal?: boolean }> }) => void) | null;
        start: () => void;
        stop: () => void;
      };
      recognition.continuous = true;
      recognition.interimResults = false;
      recognition.lang = 'en-US';
      recognition.onresult = (ev) => {
        const idx = ev.results.length - 1;
        const item = ev.results[idx];
        const line = item?.[0]?.transcript?.trim();
        if (line) {
          setLiveCaptions((prev) => [...prev.slice(-40), `${displayName}: ${line}`]);
        }
      };
      recognition.start();
      return () => {
        stopped = true;
        try {
          if (!stopped) recognition.stop();
          recognition.stop();
        } catch {
          // ignore
        }
      };
    } catch {
      return;
    }
  }, [displayName]);

  const toggleMic = () => {
    const track = rawStreamRef.current?.getAudioTracks()[0];
    if (track) {
      track.enabled = !track.enabled;
      setMicMuted(!track.enabled);
    }
  };

  const toggleCam = () => {
    const track = rawStreamRef.current?.getVideoTracks()[0];
    if (track) {
      track.enabled = !track.enabled;
      setCamMuted(!track.enabled);
    }
  };

  const handleCalibrateWall = () => {
    bgProcessorRef.current?.calibrateWall();
    setWallCalibrated(true);
    setTimeout(() => setWallCalibrated(false), 3000);
  };

  const handleLocalPianoNote = (midi: number) => {
    if (wsRef.current?.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ type: 'piano-note', payload: { midi } }));
    }
  };

  const handleWhiteboardChange = (next: {
    staffMode: 'treble' | 'grand';
    keySignature: string;
    items: WhiteboardNotationItem[];
  }) => {
    setWbStaffMode(next.staffMode);
    setWbKeySignature(next.keySignature);
    setWbItems(next.items);
    if (wsRef.current?.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ type: 'whiteboard-sync', payload: next }));
    }
  };

  const handleToggleStudentWbPermission = (allowed: boolean) => {
    setStudentCanEditWb(allowed);
    if (wsRef.current?.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ type: 'whiteboard-permission', payload: { allowed } }));
    }
  };

  const handleSaveWhiteboardSnapshot = async (snapshot: WhiteboardSnapshot) => {
    if (isPreviewMode || !token) return;
    try {
      const data = await safeFetchJson<{ archive: LessonArchive }>(
        `/api/studio/room/${encodeURIComponent(roomId)}/archive/whiteboard`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({ snapshot }),
        }
      );
      setArchive(data.archive);
    } catch (err) {
      setRecordingStatusMsg(err instanceof Error ? err.message : 'Unable to save whiteboard.');
    }
  };

  const announceSessionRecording = () => {
    if (announcedRecordingRef.current) return;
    announcedRecordingRef.current = true;
    setRecordingNoticeBanner(true);
    try {
      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        const utter = new SpeechSynthesisUtterance('This session is being recorded');
        utter.rate = 0.96;
        utter.pitch = 1;
        window.speechSynthesis.speak(utter);
      } else {
        throw new Error('speechSynthesis unavailable');
      }
    } catch {
      // Soft Web Audio chime fallback when speech synthesis is unavailable
      try {
        const ctx = new AudioContext();
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.value = 523.25;
        gain.gain.value = 0.08;
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start();
        osc.stop(ctx.currentTime + 0.25);
        osc.onended = () => void ctx.close();
      } catch {
        // ignore audio context restrictions
      }
    }
    window.setTimeout(() => setRecordingNoticeBanner(false), 9000);
  };

  const handleSaveExternalVideoLink = async () => {
    setExternalLinkErr('');
    setExternalLinkMsg('');
    if (isPreviewMode || !token || isFirebaseSessionToken(token)) {
      setExternalLinkErr('Sign in inside a live lesson room to save a video link to this lesson record.');
      return;
    }
    const check = parseAndValidateVideoUrl(externalLinkInput);
    if (!check.ok) {
      setExternalLinkErr(check.error);
      return;
    }
    setSavingExternalLink(true);
    try {
      const resp = await safeFetchJson<{ archive?: LessonArchive }>(
        `/api/studio/room/${encodeURIComponent(roomId)}/video-link`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({ videoUrl: check.url }),
        }
      );
      if (resp.archive) setArchive(resp.archive);
      setExternalLinkInput('');
      setExternalLinkMsg(`${check.providerLabel} lesson video link saved.`);
    } catch (err) {
      setExternalLinkErr(err instanceof Error ? err.message : 'Unable to save video link.');
    } finally {
      setSavingExternalLink(false);
    }
  };

  const startLocalVideoRecording = (owner: 'student' | 'teacher' | 'studio') => {
    if (typeof MediaRecorder === 'undefined') {
      setRecordingStatusMsg('Session recording is unavailable on this browser.');
      return;
    }
    if (videoRecorderRef.current && videoRecorderRef.current.state !== 'inactive') return;

    const canvas = document.createElement('canvas');
    canvas.width = 1280;
    canvas.height = 720;
    const ctx = canvas.getContext('2d');
    let recRunning = true;

    const drawComposite = () => {
      if (!recRunning || !ctx) return;
      ctx.fillStyle = '#06080D';
      ctx.fillRect(0, 0, canvas.width, canvas.height);

      const remoteVid = remoteVideoRef.current;
      const localVid = localVideoRef.current;
      if (remoteVid && remoteVid.readyState >= 2) {
        ctx.drawImage(remoteVid, 0, 0, canvas.width, canvas.height);
        if (localVid && localVid.readyState >= 2) {
          ctx.drawImage(localVid, canvas.width - 336, canvas.height - 204, 312, 176);
          ctx.strokeStyle = '#E8B954';
          ctx.lineWidth = 3;
          ctx.strokeRect(canvas.width - 336, canvas.height - 204, 312, 176);
        }
      } else if (localVid && localVid.readyState >= 2) {
        ctx.drawImage(localVid, 0, 0, canvas.width, canvas.height);
      }

      ctx.fillStyle = 'rgba(9,9,11,0.78)';
      ctx.fillRect(18, 18, 410, 32);
      ctx.fillStyle = '#EF4444';
      ctx.font = 'bold 14px sans-serif';
      ctx.fillText(`● RECORDING · Vocal Mastery Voice Studio`, 28, 39);

      requestAnimationFrame(drawComposite);
    };
    requestAnimationFrame(drawComposite);
    videoCanvasStopRef.current = () => {
      recRunning = false;
    };

    const recStream = canvas.captureStream(30);
    const localAudio = rawStreamRef.current?.getAudioTracks()[0];
    if (localAudio) recStream.addTrack(localAudio);

    const remoteStream = remoteVideoRef.current?.srcObject as MediaStream | null;
    const remoteAudio = remoteStream?.getAudioTracks()[0];
    if (remoteAudio) recStream.addTrack(remoteAudio);

    const mime = MediaRecorder.isTypeSupported('video/webm;codecs=vp9,opus')
      ? 'video/webm;codecs=vp9,opus'
      : 'video/webm';
    videoChunksRef.current = [];
    const rec = new MediaRecorder(recStream, { mimeType: mime });
    rec.ondataavailable = (ev) => {
      if (ev.data.size > 0) videoChunksRef.current.push(ev.data);
    };
    rec.onstop = () => {
      videoCanvasStopRef.current?.();
      const blob = new Blob(videoChunksRef.current, { type: mime });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `Vocal-Mastery-Session-${new Date().toISOString().slice(0, 10)}.webm`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      setRecordingStatusMsg(
        `Session video saved directly to ${owner === 'teacher' ? "teacher's" : "your"} computer. To share it in the portal, upload it to YouTube (Unlisted), Vimeo, or Google Drive and paste the link in Lesson Archive below.`
      );
      setIsRecordingLocal(false);
      setRecordingOwnerLabel(null);
    };
    rec.start(1000);
    videoRecorderRef.current = rec;
    setIsRecordingLocal(true);
    setRecordingOwnerLabel(owner);
    setRecordingStatusMsg(
      owner === 'studio'
        ? 'Recording video locally to your computer (nothing uploads to the studio server)...'
        : owner === 'student'
          ? "Recording video directly to student's local computer..."
          : "Recording fallback video to teacher's local computer (approved)..."
    );
  };

  const stopLocalVideoRecording = () => {
    if (videoRecorderRef.current && videoRecorderRef.current.state !== 'inactive') {
      videoRecorderRef.current.stop();
    }
  };

  const requestTeacherFallbackRecording = () => {
    if (wsRef.current?.readyState === WebSocket.OPEN) {
      wsRef.current.send(
        JSON.stringify({
          type: 'record-fallback-request',
          payload: { reason: "Student's local computer cannot record or has insufficient storage." },
        })
      );
      setRecordingStatusMsg('Waiting for teacher prompt approval to record to teacher computer...');
    }
  };

  const handleTeacherApproval = (approved: boolean) => {
    setTeacherApprovalRequest(null);
    if (wsRef.current?.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ type: 'record-fallback-response', payload: { approved } }));
    }
    if (approved) {
      startLocalVideoRecording('teacher');
    } else {
      setRecordingStatusMsg('Teacher declined fallback computer recording.');
    }
  };

  const handleGenerateAiNotes = async () => {
    setAiError('');
    setIsAiProcessing(true);
    try {
      let audioBase64 = '';
      if (aiAudioChunksRef.current.length > 0) {
        const audioBlob = new Blob(aiAudioChunksRef.current, { type: aiAudioMimeRef.current });
        if (audioBlob.size > 1500 && audioBlob.size < 9_500_000) {
          audioBase64 = await new Promise<string>((resolve) => {
            const reader = new FileReader();
            reader.onloadend = () => {
              const result = String(reader.result || '');
              resolve(result.includes(',') ? result.split(',')[1] : '');
            };
            reader.readAsDataURL(audioBlob);
          });
        }
      }

      const data = await safeFetchJson<{ archive: LessonArchive }>('/api/ai/transcribe-lesson', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({
          roomId,
          audioBase64,
          mimeType: aiAudioMimeRef.current,
          liveTranscriptLines: liveCaptions,
          chatCues: chatMessages.map((c) => `${c.sender}: ${c.text}`),
        }),
      });
      setArchive(data.archive);
    } catch (err) {
      setAiError(err instanceof Error ? err.message : 'Could not generate AI meeting transcript & notes.');
    } finally {
      setIsAiProcessing(false);
    }
  };

  const handleSendTeacherRemark = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!remarkInput.trim() || !token) return;
    setRemarkStatus('');
    try {
      const data = await safeFetchJson<{ archive: LessonArchive; remark?: unknown }>(
        `/api/studio/room/${encodeURIComponent(roomId)}/archive/remark`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({ text: remarkInput.trim() }),
        }
      );
      setArchive(data.archive);
      setRemarkInput('');
      setRemarkStatus('Added to Student Lesson Notes.');
      if (wsRef.current?.readyState === WebSocket.OPEN) {
        wsRef.current.send(JSON.stringify({ type: 'lesson-remark', payload: data.remark }));
      }
      setTimeout(() => setRemarkStatus(''), 3000);
    } catch (err) {
      setRemarkStatus(err instanceof Error ? err.message : 'Sign in as a teacher to push remarks.');
    }
  };

  const handleSaveStudentNotes = async () => {
    if (!token) {
      setNotesSaveStatus('Sign in to save personal notes to your Student Portal.');
      return;
    }
    try {
      const data = await safeFetchJson<{ archive: LessonArchive }>(
        `/api/studio/room/${encodeURIComponent(roomId)}/archive/student-notes`,
        {
          method: 'PUT',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({ studentNotes: studentDraftNotes }),
        }
      );
      setArchive(data.archive);
      setNotesSaveStatus('Saved to your Student Portal.');
      setTimeout(() => setNotesSaveStatus(''), 2500);
    } catch (err) {
      setNotesSaveStatus(err instanceof Error ? err.message : 'Could not save notes.');
    }
  };

  const handleEndLessonAndInvite = async () => {
    stopLocalVideoRecording();
    if (!isPreviewMode && token && !isFirebaseSessionToken(token)) {
      try {
        const resp = await safeFetchJson<{ archive?: LessonArchive }>(
          `/api/studio/room/${encodeURIComponent(roomId)}/end-lesson`,
          {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${token}`,
            },
          }
        );
        if (resp.archive) setArchive(resp.archive);
      } catch {
        // non-blocking
      }
    }
    if (wsRef.current?.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ type: 'lesson-ended-invite', payload: { roomId } }));
    }
    setEndLessonBanner(true);
  };

  const handleSendChat = (e: React.FormEvent) => {
    e.preventDefault();
    if (!chatInput.trim()) return;
    const text = chatInput.trim();
    if (wsRef.current?.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ type: 'studio-chat', payload: { text } }));
    }
    setChatMessages((prev) => [
      ...prev,
      {
        sender: `${displayName} (You)`,
        text,
        time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      },
    ]);
    setChatInput('');
  };

  const copyRoomLink = () => {
    const url = `${window.location.origin}/#studio/${roomId}`;
    void navigator.clipboard.writeText(url);
    setCopied(true);
    setTimeout(() => setCopied(false), 2500);
  };

  return (
    <div className="min-h-[calc(100vh-73px)] bg-black-brick text-white py-6">
      <div className="mx-auto max-w-[1320px] px-4 sm:px-6 space-y-5">
        {/* Room Header */}
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-white/15 pb-4">
          <div className="flex items-center gap-4">
            <button
              type="button"
              onClick={onExit}
              className="border border-white/25 bg-[#0E121A] px-3 py-1.5 text-xs font-bold text-white/90 hover:border-[#E8B954] inline-flex items-center gap-1.5 cursor-pointer"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              Leave Studio
            </button>
            <div>
              <p className="text-xs font-bold text-[#E8B954]">
                {isPreviewMode ? 'Classroom Preview Only' : `Musician Video Studio · Room ${roomId}`}
              </p>
              <h1 className="font-display text-2xl font-extrabold text-white">
                {isPreviewMode ? 'Lesson Room Preview' : roomInfo?.serviceName || 'Live Private Voice Lesson'}
              </h1>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setMusicianSound((v) => !v)}
              className={`px-3 py-1.5 text-xs font-bold border inline-flex items-center gap-1.5 cursor-pointer ${
                musicianSound
                  ? 'border-[#E8B954] bg-[#E8B954] text-[#06080D]'
                  : 'border-white/20 bg-[#0E121A] text-white/80'
              }`}
              title="Unprocessed 48kHz audio preserves vocal overtones and piano sustain"
            >
              <Sliders className="w-3.5 h-3.5" />
              {musicianSound ? 'Original Sound: ON (48kHz)' : 'Standard Voice Filter'}
            </button>
            {!isPreviewMode && (
              <button
                type="button"
                onClick={copyRoomLink}
                className="border border-white/25 bg-[#0E121A] px-3 py-1.5 text-xs font-bold text-white hover:border-[#E8B954] inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Copy className="w-3.5 h-3.5" />
                {copied ? 'Link Copied' : 'Copy Lesson Link'}
              </button>
            )}
          </div>
        </div>

        {/* Classroom Preview Notice */}
        {isPreviewMode && (
          <div className="border-2 border-[#E8B954]/60 bg-[#0E121A] p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <p className="text-xs font-bold uppercase tracking-wider text-[#E8B954]">
                Classroom Preview Only · Not a Live Lesson Link
              </p>
              <p className="text-sm text-[#EDE5D5] mt-0.5">
                Try the 88-key piano and clickable music staff whiteboard below.{' '}
                <strong>Unless you log in, you have no way to save the whiteboard.</strong> Logged-in students with
                paid lesson time can save up to <strong>3 whiteboards</strong>, and can always create new unsaved boards.
              </p>
            </div>
          </div>
        )}

        {/* Brief Red Recording Announcement (visible to both student & teacher during real lessons) */}
        {!isPreviewMode && (recordingNoticeBanner || isRecordingLocal) && (
          <div className="border-2 border-red-500/80 bg-red-950/60 px-4 py-2.5 flex items-center justify-between gap-3">
            <p className="text-sm font-extrabold text-red-400 tracking-wide">
              ● This session is being recorded locally to your computer
            </p>
            <span className="text-[11px] font-medium text-red-200/90">
              No video files are uploaded to our website. Paste a YouTube, Vimeo, or Google Drive link if you wish to share it.
            </span>
          </div>
        )}

        {/* Teacher Approval Prompt for Fallback Computer Recording */}
        {isTeacher && teacherApprovalRequest && (
          <div className="border-2 border-[#E8B954] bg-[#0E121A] p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div>
              <p className="text-xs font-bold uppercase tracking-wider text-[#E8B954]">
                Teacher Approval Required · Fallback Recording Request
              </p>
              <p className="text-sm text-white mt-0.5">
                <strong>{teacherApprovalRequest.from}</strong> reports their local computer is unavailable to save the
                session video. Approve recording to <strong>your local computer</strong> instead?
              </p>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => handleTeacherApproval(true)}
                className="bg-[#E8B954] px-4 py-2 text-xs font-bold text-[#06080D] hover:bg-[#F7D986] cursor-pointer"
              >
                Approve &amp; Record to My PC
              </button>
              <button
                type="button"
                onClick={() => handleTeacherApproval(false)}
                className="border border-white/25 px-4 py-2 text-xs font-bold text-white hover:border-white cursor-pointer"
              >
                Decline
              </button>
            </div>
          </div>
        )}

        {/* End of Lesson Download Invitation */}
        {endLessonBanner && archive && (
          <div className="border-2 border-[#F5E7C8] bg-[#0E121A] p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div>
              <p className="text-xs font-bold uppercase tracking-wider text-[#F5E7C8]">
                Lesson Complete · Notes &amp; Whiteboards Ready
              </p>
              <p className="text-sm text-white mt-0.5">
                Your session notes, teacher remarks, AI written summary, and{' '}
                <strong>{archive.whiteboards.length}</strong> musical whiteboard(s) are ready to download.
              </p>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => downloadLessonNotesPackage(archive)}
                className="bg-[#E8B954] px-4 py-2 text-xs font-bold text-[#06080D] hover:bg-[#F7D986] inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Download className="w-4 h-4" />
                Download Lesson Notes &amp; Whiteboards
              </button>
              <button
                type="button"
                onClick={() => setEndLessonBanner(false)}
                className="border border-white/25 px-3 py-2 text-xs font-bold text-white/80 cursor-pointer"
              >
                Dismiss
              </button>
            </div>
          </div>
        )}

        {mediaError && (
          <p className="border border-[#F5E7C8]/40 bg-[#0E121A] p-3 text-xs text-[#F5E7C8]">{mediaError}</p>
        )}

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          {/* Primary Video Stage + Enlargeable Staff Whiteboard + 88-Key Piano */}
          <div className="lg:col-span-8 space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              {/* Local Video */}
              <div className="relative aspect-video bg-[#06080D] border border-white/20 overflow-hidden">
                <video
                  ref={localVideoRef}
                  autoPlay
                  muted
                  playsInline
                  className="h-full w-full object-cover"
                />
                <div className="absolute bottom-2 left-2 bg-[#06080D]/85 border border-white/15 px-2.5 py-1 text-xs font-bold">
                  {displayName} (You){virtualBgEnabled ? ' · Studio Brick BG' : ''}
                  {micMuted ? ' · Muted' : ''}
                </div>
              </div>

              {/* Remote Video */}
              <div className="relative aspect-video bg-[#0E121A] border border-white/20 overflow-hidden flex items-center justify-center">
                <video
                  ref={remoteVideoRef}
                  autoPlay
                  playsInline
                  className={`h-full w-full object-cover ${peerConnected ? 'block' : 'hidden'}`}
                />
                {!peerConnected && (
                  <div className="text-center px-6">
                    <p className="font-display text-xl font-bold text-white">Waiting for Lesson Partner</p>
                    <p className="text-xs text-[#B3A996] mt-1">
                      Share the lesson link above. Live high-fidelity video and 48kHz audio connect automatically.
                    </p>
                  </div>
                )}
                {peerConnected && (
                  <div className="absolute bottom-2 left-2 bg-[#06080D]/85 border border-white/15 px-2.5 py-1 text-xs font-bold">
                    {peerName || 'Studio Partner'}
                  </div>
                )}
              </div>
            </div>

            {/* Studio Control Bar */}
            <div className="border border-white/15 bg-[#0E121A] px-4 py-3 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={toggleMic}
                    className={`px-3 py-1.5 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer border ${
                      micMuted
                        ? 'border-[#F5E7C8] bg-[#F5E7C8] text-[#06080D]'
                        : 'border-white/20 bg-[#06080D] text-white hover:border-[#E8B954]'
                    }`}
                  >
                    {micMuted ? <MicOff className="w-3.5 h-3.5" /> : <Mic className="w-3.5 h-3.5" />}
                    {micMuted ? 'Unmute Mic' : 'Mute Mic'}
                  </button>
                  <button
                    type="button"
                    onClick={toggleCam}
                    className={`px-3 py-1.5 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer border ${
                      camMuted
                        ? 'border-[#F5E7C8] bg-[#F5E7C8] text-[#06080D]'
                        : 'border-white/20 bg-[#06080D] text-white hover:border-[#E8B954]'
                    }`}
                  >
                    {camMuted ? <VideoOff className="w-3.5 h-3.5" /> : <Video className="w-3.5 h-3.5" />}
                    {camMuted ? 'Start Video' : 'Stop Video'}
                  </button>

                  <button
                    type="button"
                    onClick={() => setVirtualBgEnabled((v) => !v)}
                    className={`px-3 py-1.5 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer border ${
                      virtualBgEnabled
                        ? 'border-[#E8B954] bg-[#E8B954]/20 text-[#E8B954]'
                        : 'border-white/20 bg-[#06080D] text-white/80'
                    }`}
                  >
                    <Camera className="w-3.5 h-3.5" />
                    {virtualBgEnabled
                      ? 'Studio Brick BG: ON'
                      : isTeacher
                      ? 'Studio Brick BG: OFF'
                      : 'Optional Brick BG: OFF'}
                  </button>
                  {virtualBgEnabled && (
                    <button
                      type="button"
                      onClick={handleCalibrateWall}
                      className="border border-white/20 bg-[#06080D] hover:border-[#F5E7C8] px-2.5 py-1.5 text-xs font-bold text-[#F5E7C8] cursor-pointer"
                      title="Step aside briefly and click to key out your real room wall cleanly behind the brick studio backdrop"
                    >
                      {wallCalibrated ? 'Wall Calibrated ✓' : 'Calibrate Wall'}
                    </button>
                  )}
                </div>

                <div className="flex items-center gap-2 text-xs text-[#B3A996]">
                  <span>Input Level</span>
                  <div className="w-20 h-2 bg-white/10 overflow-hidden">
                    <div className="h-full bg-[#E8B954] transition-all" style={{ width: `${audioLevel}%` }} />
                  </div>
                </div>
              </div>

              {/* Workspace Switcher + Recording + AI Notes */}
              <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-white/10">
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setWorkspaceMode('both')}
                    className={`px-2.5 py-1.5 text-xs font-bold border cursor-pointer ${
                      workspaceMode === 'both'
                        ? 'border-[#E8B954] bg-[#E8B954] text-[#06080D]'
                        : 'border-white/20 bg-[#06080D] text-white/80'
                    }`}
                  >
                    Piano + Whiteboard
                  </button>
                  <button
                    type="button"
                    onClick={() => setWorkspaceMode('piano')}
                    className={`px-2.5 py-1.5 text-xs font-bold border inline-flex items-center gap-1 cursor-pointer ${
                      workspaceMode === 'piano'
                        ? 'border-[#E8B954] bg-[#E8B954] text-[#06080D]'
                        : 'border-white/20 bg-[#06080D] text-white/80'
                    }`}
                  >
                    <Music className="w-3 h-3" />
                    Piano Only
                  </button>
                  <button
                    type="button"
                    onClick={() => setWorkspaceMode('whiteboard')}
                    className={`px-2.5 py-1.5 text-xs font-bold border inline-flex items-center gap-1 cursor-pointer ${
                      workspaceMode === 'whiteboard'
                        ? 'border-[#E8B954] bg-[#E8B954] text-[#06080D]'
                        : 'border-white/20 bg-[#06080D] text-white/80'
                    }`}
                  >
                    <PenTool className="w-3 h-3" />
                    Whiteboard Only
                  </button>
                </div>

                {/* Video Recording + AI Notes Controls */}
                <div className="flex flex-wrap items-center gap-2">
                  {!isTeacher && !isRecordingLocal && (
                    <>
                      <button
                        type="button"
                        onClick={() => startLocalVideoRecording('student')}
                        className="bg-[#E8B954] hover:bg-[#F7D986] px-3 py-1.5 text-xs font-bold text-[#06080D] inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        <Video className="w-3.5 h-3.5" />
                        Record Lesson to My Computer
                      </button>
                      <button
                        type="button"
                        onClick={requestTeacherFallbackRecording}
                        className="border border-[#F5E7C8]/50 bg-[#06080D] hover:border-[#F5E7C8] px-2.5 py-1.5 text-[11px] font-bold text-[#F5E7C8] cursor-pointer"
                        title="Only use if your own computer cannot record locally"
                      >
                        PC Unavailable? Ask Teacher
                      </button>
                    </>
                  )}
                  {isRecordingLocal && (
                    <button
                      type="button"
                      onClick={stopLocalVideoRecording}
                      className="bg-red-600 hover:bg-red-500 px-3 py-1.5 text-xs font-bold text-white inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <Square className="w-3.5 h-3.5" />
                      Stop &amp; Save (
                      {recordingOwnerLabel === 'studio'
                        ? 'Studio Archive'
                        : recordingOwnerLabel === 'student'
                          ? 'Student PC'
                          : 'Teacher PC'}
                      )
                    </button>
                  )}

                  <button
                    type="button"
                    disabled={isAiProcessing}
                    onClick={() => void handleGenerateAiNotes()}
                    className="border border-[#E8B954] bg-[#E8B954]/15 hover:bg-[#E8B954]/25 px-3 py-1.5 text-xs font-bold text-[#E8B954] inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                  >
                    <Sparkles className="w-3.5 h-3.5" />
                    {isAiProcessing ? 'Transcribing & Writing Notes...' : 'AI Transcribe & Write Lesson Notes'}
                  </button>
                </div>
              </div>

              {recordingStatusMsg && <p className="text-xs text-[#E8B954]">{recordingStatusMsg}</p>}
              {aiError && <p className="text-xs text-[#F5E7C8] border border-white/15 bg-[#06080D] p-2">{aiError}</p>}
            </div>

            {/* Piano Keyboard (when visible & whiteboard not in full-width override unless user wants both) */}
            {(workspaceMode === 'both' || workspaceMode === 'piano') && (
              <div className="border border-white/15 bg-[#0E121A] p-4">
                <p className="text-xs font-bold text-[#E8B954] mb-2">
                  Shared 88-Key Grand Piano — Swipe or shift octaves (A0 to C8); notes sync live to your partner
                </p>
                <PianoKeyboard
                  startMidi={48}
                  endMidi={76}
                  allowRangeShift
                  highlightMidi={remoteHighlightMidi}
                  onNotePlay={handleLocalPianoNote}
                  compact
                />
              </div>
            )}

            {/* Music Whiteboard when NOT enlarged (renders inline here) */}
            {!enlargeWhiteboard && (workspaceMode === 'both' || workspaceMode === 'whiteboard') && (
              <MusicWhiteboard
                staffMode={wbStaffMode}
                keySignature={wbKeySignature}
                items={wbItems}
                studentCanEdit={studentCanEditWb}
                userRole={userRole}
                isPreviewMode={isPreviewMode}
                isLoggedIn={Boolean(user)}
                hasPaidLesson={hasPaidLesson}
                savedCount={archive?.whiteboards.length || 0}
                maxSaved={3}
                enlarged={false}
                onToggleEnlarge={() => setEnlargeWhiteboard(true)}
                onChangeState={handleWhiteboardChange}
                onToggleStudentPermission={handleToggleStudentWbPermission}
                onSaveSnapshot={handleSaveWhiteboardSnapshot}
              />
            )}
          </div>

          {/* Right Sidebar: Auto-Expanding Live Chat & Cues + Teacher Remarks / Student Notes */}
          <aside className="lg:col-span-4 space-y-4">
            {/* Compact Auto-Expanding Live Lesson Chat & Cues */}
            <div className="border border-white/15 bg-[#0E121A] flex flex-col">
              <div className="border-b border-white/10 px-4 py-2.5">
                <h2 className="font-display text-base font-extrabold text-white">
                  Live Lesson Chat &amp; Cues
                </h2>
                <p className="text-[11px] text-[#B3A996]">
                  Compact by default; expands smoothly as cues appear.
                </p>
              </div>
              <div
                className={`p-3 overflow-y-auto space-y-2 text-xs transition-all ${
                  chatMessages.length === 0 ? 'min-h-[84px] max-h-[120px]' : 'min-h-[140px] max-h-[340px]'
                }`}
              >
                {chatMessages.length === 0 ? (
                  <p className="text-[#B3A996]">
                    Repertoire cues, breath reminders, or links appear here.
                  </p>
                ) : (
                  chatMessages.map((m, idx) => (
                    <div key={idx} className="border-b border-white/10 pb-1.5">
                      <div className="flex items-center justify-between text-[#B3A996] mb-0.5">
                        <span className="font-bold text-[#E8B954]">{m.sender}</span>
                        <span className="font-mono">{m.time}</span>
                      </div>
                      <p className="text-white/95">{m.text}</p>
                    </div>
                  ))
                )}
              </div>
              <form onSubmit={handleSendChat} className="border-t border-white/10 p-2.5 flex gap-2">
                <input
                  value={chatInput}
                  onChange={(e) => setChatInput(e.target.value)}
                  className="flex-1 bg-[#06080D] border border-white/20 px-2.5 py-1.5 text-xs text-white focus:outline-none focus:border-[#E8B954]"
                  placeholder="Send a quick cue..."
                />
                <button
                  type="submit"
                  className="bg-[#E8B954] hover:bg-[#F7D986] px-3 py-1.5 text-xs font-bold text-[#06080D] cursor-pointer"
                  aria-label="Send message"
                >
                  <Send className="w-3.5 h-3.5" />
                </button>
              </form>
            </div>

            {/* Teacher Remarks & End-of-Lesson Controls */}
            {isTeacher && (
              <div className="border border-white/15 bg-[#0E121A] p-4 space-y-3">
                <p className="text-xs font-bold uppercase tracking-wider text-[#E8B954]">
                  Teacher Remarks → Auto-Populate Student Notes
                </p>
                <form onSubmit={handleSendTeacherRemark} className="space-y-2">
                  <textarea
                    rows={3}
                    value={remarkInput}
                    onChange={(e) => setRemarkInput(e.target.value)}
                    placeholder="Write coaching feedback, vocal warmups, or practice goals — synced directly into your student's Lesson Notes..."
                    className="w-full border border-white/20 bg-[#06080D] px-3 py-2 text-xs text-white focus:outline-none focus:border-[#E8B954]"
                  />
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="submit"
                      className="bg-[#E8B954] hover:bg-[#F7D986] px-3 py-1.5 text-xs font-bold text-[#06080D] cursor-pointer"
                    >
                      Post Remark to Student Notes
                    </button>
                    <button
                      type="button"
                      onClick={handleEndLessonAndInvite}
                      className="border border-[#F5E7C8] px-3 py-1.5 text-xs font-bold text-[#F5E7C8] hover:bg-[#F5E7C8]/10 cursor-pointer"
                    >
                      End Lesson &amp; Invite Download
                    </button>
                  </div>
                  {remarkStatus && (
                    <p className="text-xs text-[#E8B954] flex items-center gap-1">
                      <Check className="w-3.5 h-3.5" />
                      {remarkStatus}
                    </p>
                  )}
                </form>
              </div>
            )}

            {/* Current Lesson Notes & Archive Download Card */}
            <div className="border border-white/15 bg-[#0E121A] p-4 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5">
                  <FileText className="w-4 h-4 text-[#F5E7C8]" />
                  <h3 className="font-display text-base font-extrabold text-white">
                    Lesson Notes &amp; Whiteboards
                  </h3>
                </div>
                {archive && (
                  <button
                    type="button"
                    onClick={() => downloadLessonNotesPackage(archive)}
                    className="bg-white hover:bg-[#F5E7C8] px-2.5 py-1 text-[11px] font-bold text-[#06080D] inline-flex items-center gap-1 cursor-pointer"
                  >
                    <Download className="w-3 h-3" />
                    Download
                  </button>
                )}
              </div>

              {!isTeacher && (
                <div className="space-y-1.5">
                  <label className="block text-[11px] font-bold text-[#F5E7C8]">
                    Your Personal Notes for Current Lesson
                  </label>
                  <textarea
                    rows={3}
                    value={studentDraftNotes}
                    onChange={(e) => setStudentDraftNotes(e.target.value)}
                    placeholder="Jot down vocal sensations, lyrics, or reminders..."
                    className="w-full border border-white/20 bg-[#06080D] px-2.5 py-2 text-xs text-white focus:outline-none focus:border-[#E8B954]"
                  />
                  <div className="flex items-center justify-between">
                    <button
                      type="button"
                      onClick={() => void handleSaveStudentNotes()}
                      className="border border-[#E8B954] bg-[#E8B954]/15 px-3 py-1 text-[11px] font-bold text-[#E8B954] cursor-pointer"
                    >
                      Save Lesson Note
                    </button>
                    {notesSaveStatus && <span className="text-[11px] text-[#F5E7C8]">{notesSaveStatus}</span>}
                  </div>
                </div>
              )}

              {archive && archive.teacherRemarks.length > 0 && (
                <div className="space-y-1.5 border-t border-white/10 pt-2">
                  <p className="text-[11px] font-bold text-[#E8B954]">Teacher Remarks</p>
                  {archive.teacherRemarks.slice(-3).map((r) => (
                    <div key={r.id} className="bg-[#06080D] border-l-2 border-[#E8B954] p-2 text-xs">
                      <span className="font-bold text-[#F5E7C8]">{r.author}: </span>
                      <span className="text-white/90">{r.text}</span>
                    </div>
                  ))}
                </div>
              )}

              {archive?.aiStructuredNotes && (
                <div className="space-y-1 border-t border-white/10 pt-2">
                  <p className="text-[11px] font-bold text-[#E8B954]">AI Full Written Lesson Notes</p>
                  <div className="bg-[#06080D] border border-white/10 p-2.5 text-xs text-white/90 max-h-48 overflow-y-auto whitespace-pre-wrap">
                    {archive.aiStructuredNotes}
                  </div>
                </div>
              )}

              {archive && (
                <p className="text-[11px] text-[#B3A996]">
                  Saved Whiteboards: <strong className="text-white">{archive.whiteboards.length}</strong>
                </p>
              )}

              {!isPreviewMode && token && !isFirebaseSessionToken(token) && (
                <div className="border-t border-white/10 pt-3 space-y-2">
                  <p className="text-[11px] font-bold text-[#E8B954]">
                    Shareable Lesson Video Link (Optional)
                  </p>
                  {archive?.recordingUrl && isSafeExternalHttpsUrl(archive.recordingUrl) && (
                    <a
                      href={archive.recordingUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1.5 text-xs font-bold text-[#F5E7C8] underline underline-offset-2"
                    >
                      <Video className="w-3.5 h-3.5" />
                      Open Saved {getVideoProviderLabel(archive.recordingProvider)} Link
                    </a>
                  )}
                  <input
                    type="url"
                    value={externalLinkInput}
                    onChange={(e) => {
                      setExternalLinkInput(e.target.value);
                      if (externalLinkErr) setExternalLinkErr('');
                    }}
                    placeholder="https://youtu.be/... or Vimeo / Drive link"
                    className="w-full border border-white/20 bg-[#06080D] px-2.5 py-1.5 text-xs text-white focus:border-[#E8B954] focus:outline-none"
                  />
                  <button
                    type="button"
                    disabled={savingExternalLink}
                    onClick={() => void handleSaveExternalVideoLink()}
                    className="border border-[#E8B954] bg-[#E8B954]/15 hover:bg-[#E8B954]/25 px-3 py-1.5 text-xs font-bold text-[#E8B954] cursor-pointer disabled:opacity-50"
                  >
                    {savingExternalLink ? 'Saving...' : 'Save Lesson Video Link'}
                  </button>
                  <p className="text-[10px] text-[#B3A996] leading-relaxed">{EXTERNAL_VIDEO_PERMISSION_HINT}</p>
                  {externalLinkMsg && <p className="text-[11px] text-[#86EFAC]">{externalLinkMsg}</p>}
                  {externalLinkErr && <p className="text-[11px] text-[#FCA5A5]">{externalLinkErr}</p>}
                </div>
              )}
            </div>
          </aside>
        </div>

        {/* Enlarged Full-Width Music Whiteboard Mode */}
        {enlargeWhiteboard && (workspaceMode === 'both' || workspaceMode === 'whiteboard') && (
          <MusicWhiteboard
            staffMode={wbStaffMode}
            keySignature={wbKeySignature}
            items={wbItems}
            studentCanEdit={studentCanEditWb}
            userRole={userRole}
            isPreviewMode={isPreviewMode}
            isLoggedIn={Boolean(user)}
            hasPaidLesson={hasPaidLesson}
            savedCount={archive?.whiteboards.length || 0}
            maxSaved={3}
            enlarged={true}
            onToggleEnlarge={() => setEnlargeWhiteboard(false)}
            onChangeState={handleWhiteboardChange}
            onToggleStudentPermission={handleToggleStudentWbPermission}
            onSaveSnapshot={handleSaveWhiteboardSnapshot}
          />
        )}
      </div>
    </div>
  );
}
