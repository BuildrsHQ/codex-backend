import { useState, useEffect, useRef, useCallback } from 'react';
import Head from 'next/head';
import { useRouter } from 'next/router';
import { io } from 'socket.io-client';
import AuthGuard from '../components/AuthGuard';
import useAuthStore from '../store/authStore';
import { apiFetch, SOCKET_URL, isDemoTourActive } from '../lib/api';
import { getAvatarUrl, handleAvatarError } from '../lib/utils';
import {
  Mic, MicOff, Video, VideoOff, Monitor, PhoneOff, Send, Users, MessageSquare,
  Clock, Copy, Check, ShieldCheck, Minus, ArrowLeft, Loader2, MonitorDown,
} from 'lucide-react';

// STUN alone cannot connect two participants on different networks (symmetric NAT /
// CGNAT / corporate firewalls). The real ICE servers are fetched from the backend
// (/api/meetings/ice-config) before joining, which includes a TURN relay when the
// server is configured with one. STUN is only the fallback.
const DEFAULT_ICE_SERVERS = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
  { urls: 'stun:stun2.l.google.com:19302' },
];
let iceServersCache = DEFAULT_ICE_SERVERS;

const getInitials = (name) =>
  String(name || 'U').split(/\s+/).map((w) => w[0]).slice(0, 2).join('').toUpperCase();

function Avatar({ user, name, size = 'md' }) {
  const pfp = user?.profilePicture || user?.avatar;
  const style = size === 'lg'
    ? { width: 72, height: 72, fontSize: '1.6rem' }
    : size === 'sm' ? { width: 34, height: 34, fontSize: '0.8rem' } : {};
  return (
    <div className="mrr-avatar" style={style}>
      {pfp ? <img src={getAvatarUrl(user, name)} onError={handleAvatarError(name)} alt={name} /> : getInitials(name)}
    </div>
  );
}

function RemoteVideo({ userId, stream, muted }) {
  const ref = useRef(null);
  useEffect(() => {
    if (ref.current && stream && ref.current.srcObject !== stream) {
      ref.current.srcObject = stream;
    }
  }, [stream, userId]);
  useEffect(() => () => { if (ref.current) ref.current.srcObject = null; }, [userId]);
  return <video ref={ref} autoPlay playsInline muted={muted} style={{ width: '100%', height: '100%', objectFit: 'cover', position: 'absolute', inset: 0 }} />;
}

export default function MeetingRoom() {
  const router = useRouter();
  const user = useAuthStore((s) => s.user);
  const { roomId, meetingId, id } = router.query;

  const myId = String(user?._id || user?.id || user?.userId || '');
  const myName = user?.fullName || user?.name || 'You';

  const [meeting, setMeeting] = useState(null);
  const [meetingDocId, setMeetingDocId] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [joined, setJoined] = useState(false);
  const [joining, setJoining] = useState(false);
  const [socketStatus, setSocketStatus] = useState('idle');

  const [isMuted, setIsMuted] = useState(false);
  const [isCameraOn, setIsCameraOn] = useState(true);
  const [isSharing, setIsSharing] = useState(false);
  const [localStream, setLocalStream] = useState(null);
  const [peers, setPeers] = useState({});
  const [mySocketId, setMySocketId] = useState(null);

  const [chatMessages, setChatMessages] = useState([]);
  const [chatInput, setChatInput] = useState('');
  const [showChat, setShowChat] = useState(true);
  const [showParticipants, setShowParticipants] = useState(true);
  const [copied, setCopied] = useState(false);

  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const timerRef = useRef(null);
  const chatEndRef = useRef(null);

  const socketRef = useRef(null);
  const socketRetryRef = useRef(0);
  const mySocketIdRef = useRef(null);
  const bufferedCandidatesRef = useRef({});
  const negotiateTimersRef = useRef({});
  const negotiateRef = useRef(null);
  const restartPeerConnectionRef = useRef(null);
  const negotiationGenRef = useRef({});
  const pendingAnswerGenRef = useRef({});
  const lastNegotiateAtRef = useRef({});
  const restartScheduledRef = useRef({});
  const connectWatchdogRef = useRef(null);
  const localStreamRef = useRef(null);
  const screenStreamRef = useRef(null);
  const pcsRef = useRef({});
  const peersRef = useRef({});
  const joinedRef = useRef(false);
  const roomIdRef = useRef(null);

  const lookupKey = roomId || meetingId || id;

  const syncPeers = useCallback(() => {
    setPeers({ ...peersRef.current });
  }, []);

  const resolveMeeting = useCallback(async () => {
    if (!lookupKey) return;
    try {
      setLoading(true);
      setError(null);
      const path = roomId ? `/api/meetings/room/${encodeURIComponent(roomId)}` : `/api/meetings/${encodeURIComponent(lookupKey)}`;
      const data = await apiFetch(path);
      if (data.success && data.meeting) {
        setMeeting(data.meeting);
        setMeetingDocId(data.meeting._id);
        roomIdRef.current = data.meeting.roomId;
      }
    } catch (err) {
      setError(err.message || 'Failed to load meeting');
    } finally {
      setLoading(false);
    }
  }, [lookupKey, roomId]);

  const startTimer = useCallback(() => {
    if (timerRef.current) clearInterval(timerRef.current);
    timerRef.current = setInterval(() => setElapsedSeconds((s) => s + 1), 1000);
  }, []);

  const ensurePeer = useCallback((peerId, userName, profilePicture) => {
    let peer = peersRef.current[peerId];
    const now = Date.now();
    if (!peer) {
      peer = {
        stream: null,
        joinedAt: now,
        connected: false,
        muted: false,
        cameraOn: true,
        sharing: false,
        userName: userName || 'User',
        profilePicture: profilePicture || null,
      };
      peersRef.current[peerId] = peer;
    }
    if (userName) peer.userName = userName;
    if (profilePicture) peer.profilePicture = profilePicture;
    syncPeers();
    return peer;
  }, [syncPeers]);

  const createPeerConnection = useCallback((peerId, userName, profilePicture) => {
    if (pcsRef.current[peerId] && pcsRef.current[peerId].signalingState !== 'closed') {
      return pcsRef.current[peerId];
    }
    const pc = new RTCPeerConnection({ iceServers: iceServersCache });
    pcsRef.current[peerId] = pc;
    const peer = ensurePeer(peerId, userName, profilePicture);

    pc.onicecandidate = (e) => {
      if (e.candidate && socketRef.current && roomIdRef.current) {
        socketRef.current.emit('ice-candidate', { candidate: e.candidate, to: peerId, roomId: roomIdRef.current });
      }
    };

    pc.ontrack = (event) => {
      if (event.streams && event.streams[0]) {
        peer.stream = event.streams[0];
        peer.connected = true;
      } else if (event.track) {
        if (!peer.stream) {
          peer.stream = new MediaStream();
          peer.connected = true;
        }
        peer.stream.addTrack(event.track);
      }
      syncPeers();
    };

    pc.onconnectionstatechange = () => {
      const state = pc.connectionState;
      if (state === 'connected') {
        peer.connected = true;
        syncPeers();
      } else if (state === 'disconnected' || state === 'failed') {
        peer.connected = false;
        syncPeers();
        // ICE gave up (e.g. network changed, relay fell over) — restart the peer
        // from a clean state so negotiation + ICE gathering run again.
        if (state === 'failed' && restartPeerConnectionRef.current && !restartScheduledRef.current[peerId]) {
          restartScheduledRef.current[peerId] = setTimeout(() => {
            delete restartScheduledRef.current[peerId];
            if (restartPeerConnectionRef.current) restartPeerConnectionRef.current(peerId);
          }, 1500);
        }
      } else if (state === 'closed') {
        delete peersRef.current[peerId];
        syncPeers();
      }
    };

    pc.oniceconnectionstatechange = () => {
      const ices = pc.iceConnectionState;
      const peerIdNow = peerId;
      if (ices === 'failed' && restartPeerConnectionRef.current && !restartScheduledRef.current[peerIdNow]) {
        restartScheduledRef.current[peerIdNow] = setTimeout(() => {
          delete restartScheduledRef.current[peerIdNow];
          if (restartPeerConnectionRef.current) restartPeerConnectionRef.current(peerIdNow);
        }, 1000);
      }
    };

    const local = localStreamRef.current;
    if (local) {
      local.getTracks().forEach((track) => {
        try { pc.addTrack(track, local); } catch { /* ignore */ }
      });
    }
    return pc;
  }, [ensurePeer, syncPeers]);

  const flushIce = useCallback((peerId, pc) => {
    const buf = bufferedCandidatesRef.current[peerId] || [];
    bufferedCandidatesRef.current[peerId] = [];
    buf.forEach((c) => {
      try { pc && pc.addIceCandidate(new RTCIceCandidate(c)).catch(() => {}); } catch { /* ignore */ }
    });
  }, []);

  // Deterministic negotiation: the joiner who receives the roster offers immediately;
  // anyone who sees a peer join schedules a backup offer in case the first is lost.
  // Every offer carries a monotonically increasing generation so stale offers and
  // answers (from a closed/restarted peer connection) can be rejected safely.
  const negotiate = useCallback(async (peerId, userName, profilePicture) => {
    if (!localStreamRef.current) return;
    const pc = createPeerConnection(peerId, userName, profilePicture);
    if (pc.connectionState === 'connected') return;
    if (pc.signalingState !== 'stable') {
      // An offer for this peer is already in flight — let it complete, and let the
      // backup timer / watchdog restart it if it never does.
      return;
    }
    const gen = (negotiationGenRef.current[peerId] || 0) + 1;
    negotiationGenRef.current[peerId] = gen;
    try {
      const offer = await pc.createOffer();
      if (pc.signalingState !== 'stable') return;
      await pc.setLocalDescription(offer);
      lastNegotiateAtRef.current[peerId] = Date.now();
      if (socketRef.current && roomIdRef.current) {
        socketRef.current.emit('offer', { offer: pc.localDescription, to: peerId, roomId: roomIdRef.current, userName: myName, gen });
      }
    } catch (err) {
      console.error('Offer error for', peerId, err);
    }
  }, [createPeerConnection, myName]);

  // Restart a peer from a clean state — used when an answer is lost (leaving the
  // pc stuck in have-local-offer), when glare resolution dropped our offer, or
  // when ICE fails. Re-offerring through a fresh pc guarantees convergence.
  const restartPeerConnection = useCallback((peerId) => {
    const peer = peersRef.current[peerId];
    if (!peer) return;
    if (restartScheduledRef.current[peerId]) {
      clearTimeout(restartScheduledRef.current[peerId]);
      delete restartScheduledRef.current[peerId];
    }
    if (negotiateTimersRef.current[peerId]) {
      clearTimeout(negotiateTimersRef.current[peerId]);
      delete negotiateTimersRef.current[peerId];
    }
    delete bufferedCandidatesRef.current[peerId];
    delete pendingAnswerGenRef.current[peerId];
    if (pcsRef.current[peerId]) {
      try { pcsRef.current[peerId].close(); } catch (e) { /* ignore */ }
      delete pcsRef.current[peerId];
    }
    lastNegotiateAtRef.current[peerId] = Date.now();
    if (negotiateRef.current) negotiateRef.current(peerId, peer.userName, peer.profilePicture);
  }, []);

  negotiateRef.current = negotiate;
  restartPeerConnectionRef.current = restartPeerConnection;

  const scheduleNegotiate = useCallback((peerId, userName, profilePicture) => {
    if (negotiateTimersRef.current[peerId]) clearTimeout(negotiateTimersRef.current[peerId]);
    negotiateTimersRef.current[peerId] = setTimeout(() => {
      delete negotiateTimersRef.current[peerId];
      const pc = pcsRef.current[peerId];
      if (!pc || pc.connectionState !== 'connected') {
        restartPeerConnection(peerId);
      }
    }, 3500);
  }, [restartPeerConnection]);

  const answerOffer = useCallback(async (peerId, offer, userName, profilePicture, gen, remoteSocketId) => {
    const curGen = negotiationGenRef.current[peerId] || 0;
    if (gen != null && gen < curGen) return; // stale offer from an older round

    let pc = pcsRef.current[peerId];
    const st = pc ? pc.signalingState : 'new';
    if (pc && (st === 'have-local-offer' || st === 'have-remote-offer')) {
      const mySid = mySocketIdRef.current;
      const winGlare = Boolean(remoteSocketId && mySid && mySid < remoteSocketId);
      if (st === 'have-remote-offer') {
        if (gen != null && gen === (pendingAnswerGenRef.current[peerId] || 0)) return; // duplicate
      } else if (winGlare) {
        return; // we already hold our own live offer — they will answer ours instead
      }
      // We lost the glare (or must re-answer a newer offer) — tear down our in-flight
      // negotiation and respond to theirs cleanly instead of cross-wiring two offers.
      if (restartScheduledRef.current[peerId]) {
        clearTimeout(restartScheduledRef.current[peerId]);
        delete restartScheduledRef.current[peerId];
      }
      try { pc.close(); } catch (e) { /* ignore */ }
      delete pcsRef.current[peerId];
    }
    pc = createPeerConnection(peerId, userName, profilePicture);
    const answerGen = (gen != null ? gen : curGen);
    pendingAnswerGenRef.current[peerId] = answerGen;
    try {
      await pc.setRemoteDescription(offer);
      flushIce(peerId, pc);
      const answer = await pc.createAnswer();
      await pc.setLocalDescription(answer);
      lastNegotiateAtRef.current[peerId] = Date.now();
      if (socketRef.current && roomIdRef.current) {
        socketRef.current.emit('answer', { answer: pc.localDescription, to: peerId, roomId: roomIdRef.current, gen: answerGen });
      }
    } catch (err) {
      console.error('Answer error for', peerId, err);
      delete pendingAnswerGenRef.current[peerId];
    }
  }, [createPeerConnection, flushIce]);

  const acceptAnswer = useCallback(async (peerId, answer, gen) => {
    const pc = pcsRef.current[peerId];
    if (!pc || pc.signalingState !== 'have-local-offer') return;
    const curGen = negotiationGenRef.current[peerId] || 0;
    if (gen != null && gen !== curGen) return; // stale — a newer negotiation is in flight
    try {
      await pc.setRemoteDescription(answer);
      flushIce(peerId, pc);
      lastNegotiateAtRef.current[peerId] = Date.now();
    } catch (err) {
      console.error('Set remote answer failed for', peerId, err);
    }
  }, [flushIce]);

  const bufferIce = useCallback((peerId, candidate) => {
    const pc = pcsRef.current[peerId];
    if (pc && pc.remoteDescription) {
      try { pc.addIceCandidate(new RTCIceCandidate(candidate)).catch(() => {}); } catch { /* ignore */ }
    } else {
      bufferedCandidatesRef.current[peerId] = bufferedCandidatesRef.current[peerId] || [];
      bufferedCandidatesRef.current[peerId].push(candidate);
    }
  }, []);

  const disconnectPeer = useCallback((peerId) => {
    if (negotiateTimersRef.current[peerId]) {
      clearTimeout(negotiateTimersRef.current[peerId]);
      delete negotiateTimersRef.current[peerId];
    }
    if (restartScheduledRef.current[peerId]) {
      clearTimeout(restartScheduledRef.current[peerId]);
      delete restartScheduledRef.current[peerId];
    }
    delete bufferedCandidatesRef.current[peerId];
    delete pendingAnswerGenRef.current[peerId];
    delete negotiationGenRef.current[peerId];
    delete lastNegotiateAtRef.current[peerId];
    if (pcsRef.current[peerId]) {
      try { pcsRef.current[peerId].close(); } catch { /* ignore */ }
      delete pcsRef.current[peerId];
    }
    delete peersRef.current[peerId];
    syncPeers();
  }, [syncPeers]);

  const attachSocket = useCallback(() => {
    const token = typeof window !== 'undefined' ? localStorage.getItem('authToken') : null;
    if (!token || isDemoTourActive()) return;

    const socket = io(`${SOCKET_URL}/meeting`, { auth: { token }, transports: ['websocket', 'polling'] });
    socketRef.current = socket;
    setSocketStatus('connecting');

    socket.on('connect', () => {
      setSocketStatus('connected');
      mySocketIdRef.current = socket.id;
      setMySocketId(socket.id);
      if (roomIdRef.current) {
        socket.emit('join-room', { roomId: roomIdRef.current, userId: myId });
      }
    });

    socket.on('connect_error', (err) => {
      console.error('Meeting socket connect error:', err.message);
      const attempts = socketRetryRef.current + 1;
      socketRetryRef.current = attempts;
      setSocketStatus('error');
      if (attempts <= 5) {
        setError(`Realtime connection lost. Reconnecting... (attempt ${attempts}/5)`);
        setTimeout(() => {
          if (socketRef.current) { socketRef.current.disconnect(); socketRef.current = null; }
          attachSocket();
        }, 2500 * attempts);
      } else {
        setError('Cannot reach the realtime server. Check your connection and rejoin the meeting.');
      }
    });

    socket.on('room-users', ({ users }) => {
      (users || []).forEach((u) => {
        if (u.socketId && u.socketId !== mySocketIdRef.current) {
          negotiate(u.socketId, u.userName, u.profilePicture);
        }
      });
    });

    socket.on('user-connected', ({ socketId, userId, userName, profilePicture }) => {
      if (!socketId || socketId === mySocketIdRef.current) return;
      const pc = pcsRef.current[socketId];
      if (!pc || pc.connectionState !== 'connected') {
        scheduleNegotiate(socketId, userName, profilePicture);
      }
    });

    socket.on('user-disconnected', ({ socketId, userId }) => {
      if (socketId && socketId !== mySocketIdRef.current) disconnectPeer(socketId);
    });

    socket.on('offer', ({ offer, socketId, userId, userName, gen }) => {
      if (!socketId || socketId === mySocketIdRef.current) return;
      answerOffer(socketId, offer, userName, null, gen, socketId);
    });

    socket.on('answer', ({ answer, socketId, userId, gen }) => {
      if (!socketId || socketId === mySocketIdRef.current) return;
      acceptAnswer(socketId, answer, gen);
    });

    socket.on('ice-candidate', ({ candidate, socketId, userId }) => {
      if (!candidate || !socketId || socketId === mySocketIdRef.current) return;
      bufferIce(socketId, candidate);
    });

    socket.on('chat-message', ({ userId, userName, message, timestamp }) => {
      setChatMessages((prev) => {
        if (prev.some((m) => m.id === `${userId}-${timestamp}`)) return prev;
        return [
          ...prev,
          {
            id: `${userId}-${new Date(timestamp).getTime()}`,
            sender: String(userId) === myId ? myName : userName || 'User',
            text: message,
            time: new Date(timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
            isOwn: String(userId) === myId,
          },
        ];
      });
    });

    const peerKeyFor = (socketId, userId) => {
      if (socketId && peersRef.current[socketId]) return socketId;
      if (userId) {
        const keys = Object.keys(peersRef.current).filter((k) => String(peersRef.current[k].userId) === String(userId));
        if (keys.length === 1) return keys[0];
      }
      return null;
    };

    socket.on('mic-toggled', ({ socketId, userId, isMicOn }) => {
      const key = peerKeyFor(socketId, userId);
      if (key && peersRef.current[key]) { peersRef.current[key].muted = !isMicOn; syncPeers(); }
    });

    socket.on('camera-toggled', ({ socketId, userId, isCameraOn }) => {
      const key = peerKeyFor(socketId, userId);
      if (key && peersRef.current[key]) { peersRef.current[key].cameraOn = isCameraOn; syncPeers(); }
    });

    socket.on('screen-share-started', ({ socketId, userId }) => {
      const key = peerKeyFor(socketId, userId);
      if (key && peersRef.current[key]) { peersRef.current[key].sharing = true; syncPeers(); }
    });

    socket.on('screen-share-stopped', ({ socketId, userId }) => {
      const key = peerKeyFor(socketId, userId);
      if (key && peersRef.current[key]) { peersRef.current[key].sharing = false; syncPeers(); }
    });

    socket.on('meeting-ended', () => { router.push('/meetings'); });
  }, [myId, myName, negotiate, scheduleNegotiate, disconnectPeer, answerOffer, acceptAnswer, bufferIce, syncPeers, router]);

  const startConnectWatchdog = useCallback(() => {
    if (connectWatchdogRef.current) return;
    connectWatchdogRef.current = setInterval(() => {
      const now = Date.now();
      Object.keys(pcsRef.current).forEach((peerId) => {
        const pc = pcsRef.current[peerId];
        if (!pc || pc.connectionState === 'connected' || pc.connectionState === 'closed' || pc.connectionState === 'disconnected') return;
        if (restartScheduledRef.current[peerId]) return;
        const last = lastNegotiateAtRef.current[peerId] || 0;
        // Stuck in new/connecting/failed past the grace window — force a clean restart.
        if (now - last > 9000) {
          if (restartPeerConnectionRef.current) restartPeerConnectionRef.current(peerId);
        }
      });
    }, 4000);
  }, []);

  const fetchIceConfig = useCallback(async () => {
    try {
      const data = await apiFetch('/api/meetings/ice-config');
      if (data.success && Array.isArray(data.iceServers) && data.iceServers.length) {
        iceServersCache = data.iceServers;
      }
    } catch (err) {
      console.error('Failed to load ICE config:', err.message);
    }
  }, []);

  const joinRoom = useCallback(async () => {
    if (!roomIdRef.current || joinedRef.current) return;
    joinedRef.current = true;

    setJoining(true);
    setError(null);
    try {
      if (!localStreamRef.current) {
        const stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: true });
        localStreamRef.current = stream;
        setLocalStream(stream);
      }
      setJoined(true);
      setElapsedSeconds(0);
      startTimer();
      fetchIceConfig();
      attachSocket();
      startConnectWatchdog();
      setSocketStatus('connecting');
    } catch (err) {
      joinedRef.current = false;
      setJoining(false);
      setError('Unable to access camera/microphone. Check browser permissions.');
      return;
    }
    setJoining(false);
  }, [attachSocket, fetchIceConfig, startConnectWatchdog, startTimer]);

  useEffect(() => {
    resolveMeeting();
    return () => {
      if (timerRef.current) clearInterval(timerRef.current);
    };
  }, [resolveMeeting]);

  useEffect(() => {
    if (chatEndRef.current) chatEndRef.current.scrollIntoView({ behavior: 'smooth' });
  }, [chatMessages]);

  useEffect(() => () => {
    if (socketRef.current) {
      if (roomIdRef.current) socketRef.current.emit('leave-room', { roomId: roomIdRef.current });
      socketRef.current.disconnect();
    }
    if (connectWatchdogRef.current) clearInterval(connectWatchdogRef.current);
    connectWatchdogRef.current = null;
    Object.values(negotiateTimersRef.current).forEach((t) => clearTimeout(t));
    negotiateTimersRef.current = {};
    Object.values(restartScheduledRef.current).forEach((t) => clearTimeout(t));
    restartScheduledRef.current = {};
    bufferedCandidatesRef.current = {};
    Object.values(pcsRef.current).forEach((pc) => { try { pc.close(); } catch { /* ignore */ } });
    pcsRef.current = {};
    peersRef.current = {};
    if (localStreamRef.current) localStreamRef.current.getTracks().forEach((t) => t.stop());
    if (screenStreamRef.current) screenStreamRef.current.getTracks().forEach((t) => t.stop());
  }, []);

  const handleToggleMute = () => {
    const next = !isMuted;
    setIsMuted(next);
    if (localStreamRef.current) {
      localStreamRef.current.getAudioTracks().forEach((t) => { t.enabled = !next; });
    }
    if (socketRef.current && roomIdRef.current) {
      socketRef.current.emit('mic-toggle', { roomId: roomIdRef.current, isMicOn: !next });
    }
  };

  const handleToggleCamera = () => {
    const next = !isCameraOn;
    setIsCameraOn(next);
    if (localStreamRef.current) {
      localStreamRef.current.getVideoTracks().forEach((t) => { t.enabled = next; });
    }
    if (socketRef.current && roomIdRef.current) {
      socketRef.current.emit('camera-toggle', { roomId: roomIdRef.current, isCameraOn: next });
    }
  };

  const handleToggleShare = async () => {
    if (isSharing) {
      const screenStream = screenStreamRef.current;
      if (screenStream) screenStream.getTracks().forEach((t) => t.stop());
      screenStreamRef.current = null;
      setIsSharing(false);
      const videoTrack = localStreamRef.current?.getVideoTracks()[0] || null;
      Object.values(pcsRef.current).forEach((pc) => {
        const sender = pc.getSenders().find((s) => s.track && s.track.kind === 'video');
        if (sender && videoTrack) sender.replaceTrack(videoTrack).catch(() => {});
      });
      if (socketRef.current && roomIdRef.current) {
        socketRef.current.emit('screen-share-stopped', { roomId: roomIdRef.current });
      }
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: false });
      screenStreamRef.current = stream;
      const screenTrack = stream.getVideoTracks()[0];
      setIsSharing(true);
      Object.values(pcsRef.current).forEach((pc) => {
        const sender = pc.getSenders().find((s) => s.track && s.track.kind === 'video');
        if (sender && screenTrack) sender.replaceTrack(screenTrack).catch(() => {});
      });
      stream.getVideoTracks()[0].addEventListener('ended', () => {
        if (screenStreamRef.current) screenStreamRef.current.getTracks().forEach((t) => t.stop());
        screenStreamRef.current = null;
        setIsSharing(false);
        const videoTrack = localStreamRef.current?.getVideoTracks()[0] || null;
        Object.values(pcsRef.current).forEach((pc) => {
          const sender = pc.getSenders().find((s) => s.track && s.track.kind === 'video');
          if (sender && videoTrack) sender.replaceTrack(videoTrack).catch(() => {});
        });
        if (socketRef.current && roomIdRef.current) {
          socketRef.current.emit('screen-share-stopped', { roomId: roomIdRef.current });
        }
      });
      if (socketRef.current && roomIdRef.current) {
        socketRef.current.emit('screen-share-started', { roomId: roomIdRef.current });
      }
    } catch {
      // user cancelled screen share prompt
    }
  };

  const leaveMeeting = useCallback(() => {
    if (socketRef.current && roomIdRef.current) {
      socketRef.current.emit('leave-room', { roomId: roomIdRef.current });
    }
    if (meetingDocId) {
      apiFetch(`/api/meetings/${meetingDocId}/leave`, { method: 'POST' }).catch(() => {});
    }
    Object.values(negotiateTimersRef.current).forEach((t) => clearTimeout(t));
    negotiateTimersRef.current = {};
    bufferedCandidatesRef.current = {};
    Object.values(pcsRef.current).forEach((pc) => { try { pc.close(); } catch { /* ignore */ } });
    pcsRef.current = {};
    peersRef.current = {};
    setPeers({});
    if (localStreamRef.current) localStreamRef.current.getTracks().forEach((t) => t.stop());
    if (screenStreamRef.current) screenStreamRef.current.getTracks().forEach((t) => t.stop());
    if (timerRef.current) clearInterval(timerRef.current);
    setJoined(false);
    router.push('/meetings');
  }, [meetingDocId, router]);

  const handleSendChat = (e) => {
    e.preventDefault();
    if (!chatInput.trim()) return;
    const text = chatInput.trim();
    if (socketRef.current && roomIdRef.current) {
      socketRef.current.emit('chat-message', { roomId: roomIdRef.current, message: text, userName: myName });
    }
    setChatMessages((prev) => [
      ...prev,
      { id: `local-${Date.now()}`, sender: myName, text, time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }), isOwn: true },
    ]);
    setChatInput('');
  };

  const handleCopyRoom = async () => {
    try {
      await navigator.clipboard.writeText(meeting?.roomId || '');
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch { /* clipboard unavailable */ }
  };

  const formatTime = (totalSeconds) => {
    const hrs = Math.floor(totalSeconds / 3600);
    const mins = Math.floor((totalSeconds % 3600) / 60);
    const secs = totalSeconds % 60;
    const parts = [];
    if (hrs > 0) parts.push(String(hrs).padStart(2, '0'));
    parts.push(String(mins).padStart(2, '0'));
    parts.push(String(secs).padStart(2, '0'));
    return parts.join(':');
  };

  const remotePeers = Object.entries(peers).filter(([pid]) => pid !== mySocketId);
  const isHost = String(meeting?.host?._id || meeting?.host || '') === myId;

  if (loading) {
    return (
      <AuthGuard>
        <Head>
          <title>Meeting Room - BuildrsHQ</title>
          <link rel="icon" href="/buildrs.png" />
        </Head>
        <div className="mrr-page" style={{ alignItems: 'center', justifyContent: 'center' }}>
          <div className="flex items-center gap-3 text-[#9aaeba]">
            <Loader2 className="w-5 h-5 animate-spin" />
            <span className="text-sm">Entering meeting room...</span>
          </div>
        </div>
      </AuthGuard>
    );
  }

  return (
    <AuthGuard>
      <Head>
        <title>{meeting?.title ? `${meeting.title} - BuildrsHQ` : 'Meeting Room - BuildrsHQ'}</title>
        <link rel="icon" href="/buildrs.png" />
      </Head>

      <div className="mrr-page">
        <div className="mrr-topbar">
          <button type="button" className="mrr-brand" onClick={() => router.push('/dashboard')} title="Back to Dashboard">
            <span className="mrr-dot" />
            <span>Buildrs <em>HQ</em></span>
          </button>

          <div className="mrr-title-wrap">
            <h1 className="mrr-title">{meeting?.title || 'Meeting Room'}</h1>
            <span className={`mrr-live ${joined ? '' : 'is-idle'}`}>
              <span className="mrr-pulse" />
              {joined ? 'Live' : 'Idle'}
            </span>
            {socketStatus === 'error' && (<span className="mrr-live is-idle" style={{ background: 'rgba(236,20,20,0.12)', borderColor: 'rgba(236,20,20,0.35)', color: '#ec1414' }}>Reconnecting</span>)}
          </div>

          <div className="mrr-top-right">
            <span className="mrr-enc"><ShieldCheck className="w-3.5 h-3.5" /> Encrypted</span>
            {joined && (
              <span className="mrr-timer"><Clock className="w-3.5 h-3.5" /><b>{formatTime(elapsedSeconds)}</b></span>
            )}
            {joined && (
              <button type="button" className="mrr-leave" onClick={leaveMeeting}>
                <PhoneOff className="w-3.5 h-3.5" />
                Leave
              </button>
            )}
          </div>
        </div>

        <div className="mrr-body">
          {error && (
            <div style={{ position: 'absolute', top: '4.5rem', left: '50%', transform: 'translateX(-50%)', zIndex: 20, width: 'min(520px, 90vw)' }}>
              <div className="mrr-error">
                <Minus className="w-4 h-4 flex-shrink-0" />
                <p>{error}</p>
              </div>
            </div>
          )}

          {!joined && meeting && (
            <div className="mrr-lobby">
              <div className="mrr-lobby-card">
                <h2 className="mrr-lobby-title">{meeting.title || 'Meeting Room'}</h2>
                <p className="mrr-lobby-sub">
                  by {meeting.host?.fullName || meeting.host?.name || 'Host'}
                  {meeting.scheduledAt ? ` · ${new Date(meeting.scheduledAt).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })}` : ''}
                </p>
                <div className="mrr-lobby-row">
                  {meeting.roomId}
                  <button type="button" className="mrr-lobby-copy" onClick={handleCopyRoom} title="Copy room code">
                    {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                  </button>
                </div>
                <div className="mrr-lobby-count">
                  {(meeting.participants || []).length || 1} participant{(meeting.participants || []).length !== 1 ? 's' : ''} · join to enter the room
                </div>
                <button type="button" className="mrr-join" onClick={joinRoom} disabled={joining}>
                  {joining ? <Loader2 className="w-4 h-4 animate-spin" /> : <Video className="w-4 h-4" />}
                  {joining ? 'Joining...' : 'Join Meeting'}
                </button>
                <button type="button" className="mrr-back" onClick={() => router.push('/meetings')}>
                  <ArrowLeft className="w-3.5 h-3.5" />
                  Back to Meetings
                </button>
              </div>
            </div>
          )}

          {!joined && !meeting && (
            <div className="mrr-lobby">
              <div className="mrr-lobby-card">
                <h2 className="mrr-lobby-title">Meeting unavailable</h2>
                <p className="mrr-lobby-sub">The meeting could not be loaded or has already ended.</p>
                <button type="button" className="mrr-back" onClick={() => router.push('/meetings')}>
                  <ArrowLeft className="w-3.5 h-3.5" />
                  Back to Meetings
                </button>
              </div>
            </div>
          )}

          {joined && (
            <>
              <div className="mrr-stage">
                <div className="mrr-grid">
                  <div className="mrr-tile is-self">
                    {localStream && isCameraOn && (
                      <video autoPlay playsInline muted ref={(el) => { if (el && el.srcObject !== localStream) el.srcObject = localStream; }} style={{ width: '100%', height: '100%', objectFit: 'cover', position: 'absolute', inset: 0 }} />
                    )}
                    {(!localStream || !isCameraOn) && (
                      <Avatar user={user} name={myName} size="lg" />
                    )}
                    <span className="mrr-tile-label">
                      <span className="mrr-status-dot" />
                      {myName} <span className="mrr-role">· You</span>
                    </span>
                    <span className="mrr-mute-chip" title={isMuted ? 'Muted' : 'Mic on'}>
                      {isMuted ? <MicOff className="w-3.5 h-3.5" /> : <Mic className="w-3.5 h-3.5" />}
                    </span>
                  </div>

                  {remotePeers.map(([pid, peer]) => (
                    <div key={pid} className="mrr-tile">
                      {peer.stream ? (
                        <RemoteVideo userId={pid} stream={peer.stream} muted={peer.muted} />
                      ) : (
                        <Avatar user={{ profilePicture: peer.profilePicture }} name={peer.userName} size="lg" />
                      )}
                      <span className="mrr-tile-label">
                        <span className="mrr-status-dot" />
                        {peer.userName} {peer.connected === false && <span className="mrr-role">· connecting</span>}
                        {peer.sharing && <span className="mrr-role" style={{ color: '#12dce5' }}> · sharing</span>}
                      </span>
                      <span className="mrr-mute-chip" title={peer.muted ? 'Muted' : 'Mic on'}>
                        {peer.muted ? <MicOff className="w-3.5 h-3.5" /> : <Mic className="w-3.5 h-3.5" />}
                      </span>
                    </div>
                  ))}

                  {remotePeers.length === 0 && (
                    <div className="mrr-tile is-empty" style={{ alignItems: 'center', justifyContent: 'center', gap: '0.75rem' }}>
                      <span className="mrr-live is-idle"><span className="mrr-pulse" /> Waiting for others to join</span>
                    </div>
                  )}
                </div>

                <div className="mrr-controls">
                  <button
                    type="button"
                    className={`mrr-ctrl ${isMuted ? 'is-muted' : ''}`}
                    onClick={handleToggleMute}
                    title={isMuted ? 'Unmute' : 'Mute'}
                  >
                    {isMuted ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
                  </button>
                  <button
                    type="button"
                    className={`mrr-ctrl ${!isCameraOn ? 'is-muted' : ''}`}
                    onClick={handleToggleCamera}
                    title={isCameraOn ? 'Turn off camera' : 'Turn on camera'}
                  >
                    {isCameraOn ? <Video className="w-4 h-4" /> : <VideoOff className="w-4 h-4" />}
                  </button>
                  <button
                    type="button"
                    className={`mrr-ctrl ${isSharing ? 'is-brand' : ''}`}
                    onClick={handleToggleShare}
                    title={isSharing ? 'Stop sharing' : 'Share screen'}
                  >
                    {isSharing ? <MonitorDown className="w-4 h-4" /> : <Monitor className="w-4 h-4" />}
                  </button>
                  <button type="button" className="mrr-ctrl is-danger" onClick={leaveMeeting} title="Leave meeting">
                    <PhoneOff className="w-4 h-4" />
                  </button>
                </div>
              </div>

              <div className="mrr-panel">
                <div className="mrr-panel-head">
                  <div className="mrr-tabs">
                    <button
                      type="button"
                      className={`mrr-tab ${showParticipants && !showChat ? 'is-on' : ''}`}
                      onClick={() => { setShowParticipants(true); setShowChat(false); }}
                    >
                      <Users className="w-3.5 h-3.5" />
                      People
                      <span className="mrr-tab-count">{remotePeers.length + 1}</span>
                    </button>
                    <button
                      type="button"
                      className={`mrr-tab ${showChat ? 'is-on' : ''}`}
                      onClick={() => { setShowChat(true); setShowParticipants(false); }}
                    >
                      <MessageSquare className="w-3.5 h-3.5" />
                      Chat
                      <span className="mrr-tab-count">{chatMessages.length}</span>
                    </button>
                  </div>
                </div>

                {showParticipants && !showChat && (
                  <div className="mrr-panel-body">
                    <div className="mrr-panel-list">
                      <div className="mrr-person">
                        <Avatar user={user} name={myName} size="sm" />
                        <div className="min-w-0">
                          <div className="mrr-person-name">{myName} (You)</div>
                          {isHost && <div className="mrr-person-role">Host</div>}
                        </div>
                        <span className="mrr-person-status" />
                      </div>

                      {remotePeers.map(([pid, peer]) => (
                        <div key={pid} className="mrr-person">
                          <Avatar user={{ profilePicture: peer.profilePicture }} name={peer.userName} size="sm" />
                          <div className="min-w-0">
                            <div className="mrr-person-name">{peer.userName}</div>
                            <div className="mrr-person-role">
                              {peer.connected === false ? 'connecting' : peer.sharing ? 'sharing screen' : 'joined'}
                            </div>
                          </div>
                          {peer.connected === false ? (
                            <span style={{ marginLeft: 'auto', width: 14, height: 14, borderRadius: '50%', border: '2px solid rgba(255,255,255,0.15)' }} />
                          ) : (
                            <span className="mrr-person-status" />
                          )}
                        </div>
                      ))}

                      {remotePeers.length === 0 && (
                        <div className="mrr-chat-empty">No one else is in the room yet.</div>
                      )}
                    </div>
                  </div>
                )}

                {showChat && (
                  <div className="mrr-chat">
                    <div className="mrr-chat-list">
                      {chatMessages.length === 0 && (
                        <div className="mrr-chat-empty">No messages yet. Everyone in the room sees this chat in real time.</div>
                      )}
                      {chatMessages.map((msg) => (
                        <div key={msg.id} className={`mrr-msg ${msg.isOwn ? 'is-own' : ''}`}>
                          <div className="mrr-msg-meta">
                            <span>{msg.sender}</span>
                            <span>{msg.time}</span>
                          </div>
                          <div className="mrr-msg-bubble">{msg.text}</div>
                        </div>
                      ))}
                      <div ref={chatEndRef} />
                    </div>
                    <form onSubmit={handleSendChat} className="mrr-chat-form">
                      <input
                        type="text"
                        className="mrr-chat-input"
                        placeholder="Type a message..."
                        value={chatInput}
                        onChange={(e) => setChatInput(e.target.value)}
                      />
                      <button type="submit" className="mrr-chat-send" disabled={!chatInput.trim()}>
                        <Send className="w-4 h-4" />
                      </button>
                    </form>
                  </div>
                )}
              </div>
            </>
          )}
        </div>
      </div>
    </AuthGuard>
  );
}