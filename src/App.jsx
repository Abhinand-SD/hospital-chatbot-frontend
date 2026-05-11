import { useEffect, useMemo, useState, useRef } from 'react';
import axios from 'axios';

const API_BASE = import.meta.env.VITE_API_BASE_URL || 'http://localhost:3000';
const SLOT_OPTIONS = ['09:30 AM', '11:00 AM', '04:30 PM', '06:00 PM'];
const EMERGENCY_REGEX = /(emergency|ambulance|accident|stroke|heart attack|severe bleeding|unconscious)/i;

const initialBot = {
  from: 'bot',
  kind: 'text',
  text: 'Hello! I am your healthcare assistant. Search by doctor name, specialty, hospital, or symptoms like fever.'
};

function getUpcomingDates() {
  const options = [];
  const today = new Date();

  for (let i = 0; i < 4; i += 1) {
    const date = new Date(today);
    date.setDate(today.getDate() + i);
    options.push(date.toISOString().slice(0, 10));
  }

  return options;
}

function formatDateLabel(dateText) {
  const date = new Date(dateText);
  if (Number.isNaN(date.getTime())) return dateText;

  return new Intl.DateTimeFormat('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric'
  }).format(date);
}

export default function App() {
  const api = useMemo(
    () => axios.create({
      baseURL: API_BASE,
      withCredentials: true
    }),
    []
  );

  const [messages, setMessages] = useState([initialBot]);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [authLoading, setAuthLoading] = useState(false);
  const [sessionLoading, setSessionLoading] = useState(true);
  const [dashboardLoading, setDashboardLoading] = useState(false);
  const [authUser, setAuthUser] = useState(null);
  const [authMode, setAuthMode] = useState('login');
  const [showDashboard, setShowDashboard] = useState(false);
  const [authError, setAuthError] = useState('');
  const [authForm, setAuthForm] = useState({
    name: '',
    email: '',
    password: '',
    phone: '',
    role: 'patient'
  });
  const [hospitals, setHospitals] = useState([]);
  const [verifyForm, setVerifyForm] = useState({ hospital: '', doctorCode: '' });
  const [verifyLoading, setVerifyLoading] = useState(false);
  const [myAppointments, setMyAppointments] = useState([]);
  const [myDoctors, setMyDoctors] = useState([]);
  const [dateOptions] = useState(getUpcomingDates());
  const [booking, setBooking] = useState({
    active: false,
    doctor: null,
    patientName: '',
    appointmentDate: '',
    slot: '',
    phone: '',
    step: null
  });
  // Intelligent fallback state: tracks when a doctor is unavailable
  const [fallback, setFallback] = useState({
    active: false,
    doctorName: '',
    step: null // 'ask-symptoms' | 'loading' | 'done'
  });
  const [adminStats, setAdminStats] = useState(null);
  const [adminFeedback, setAdminFeedback] = useState([]);
  const [patientHistory, setPatientHistory] = useState([]);
  const [consulting, setConsulting] = useState({ active: false, appointment: null, notes: '', treatment: '' });
  const [rescheduling, setRescheduling] = useState({ active: false, appointment: null, date: '', slot: '' });
  const [showTodayOnly, setShowTodayOnly] = useState(false);
  const [activeTab, setActiveTab] = useState('appointments'); // 'appointments' | 'doctors' | 'stats' | 'feedback'

  const chatEndRef = useRef(null);

  const scrollToBottom = () => {
    chatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  };

  useEffect(() => {
    scrollToBottom();
  }, [messages]);

  const canSend = useMemo(() => input.trim().length > 0 && !loading, [input, loading]);
  const isPatient = authUser?.role === 'patient';

  useEffect(() => {
    const loadSession = async () => {
      setSessionLoading(true);
      try {
        const { data } = await api.get('/api/auth/me');
        setAuthUser(data.user || null);
      } catch (error) {
        setAuthUser(null);
      } finally {
        setSessionLoading(false);
      }
    };

    const loadHospitals = async () => {
      try {
        const { data } = await api.get('/api/hospitals');
        setHospitals(data.hospitals || []);
      } catch (error) {
        setHospitals([]);
      }
    };

    loadSession();
    loadHospitals();
  }, [api]);

  const addMessage = (message) => setMessages((prev) => [...prev, message]);

  const loadMyAppointments = async () => {
    if (!authUser) return;

    setDashboardLoading(true);
    try {
      const endpoint = authUser.role === 'doctor' ? '/api/doctors/appointments' : '/api/appointments/me';
      const { data } = await api.get(endpoint);
      setMyAppointments(data.appointments || []);
    } catch (error) {
      setMyAppointments([]);
    } finally {
      setDashboardLoading(false);
    }
  };

  const switchAuthMode = (mode) => {
    setAuthError('');
    setAuthMode(mode);
  };

  const handleAuthSubmit = async (event) => {
    event.preventDefault();
    setAuthLoading(true);
    setAuthError('');

    try {
      if (authMode === 'register') {
        const payload = {
          name: authForm.name,
          email: authForm.email,
          password: authForm.password,
          role: authForm.role
        };

        if (authForm.phone.trim()) {
          payload.phoneNumber = authForm.phone;
        }

        const { data } = await api.post('/api/auth/register', payload);
        setAuthUser(data.user);
        addMessage({ from: 'bot', kind: 'text', text: `Welcome ${data.user.name}. Your account is ready.` });
      } else {
        const { data } = await api.post('/api/auth/login', {
          email: authForm.email,
          password: authForm.password
        });
        setAuthUser(data.user);
        addMessage({ from: 'bot', kind: 'text', text: `Welcome back ${data.user.name}.` });
      }

      setAuthForm({ name: '', email: '', password: '', phone: '', role: 'patient' });
      setShowDashboard(false);
    } catch (error) {
      setAuthError(error?.response?.data?.message || 'Unable to complete authentication.');
    } finally {
      setAuthLoading(false);
    }
  };

  const logout = async () => {
    try {
      await api.post('/api/auth/logout');
    } catch (error) {
      // Ignore logout network errors and clear local session anyway.
    }

    setAuthUser(null);
    setShowDashboard(false);
    setMyAppointments([]);
    addMessage({ from: 'bot', kind: 'text', text: 'You have been logged out.' });
  };

  const handleVerifySubmit = async (e) => {
    e.preventDefault();
    setVerifyLoading(true);
    try {
      const { data } = await api.patch('/api/auth/verify', verifyForm);
      setAuthUser(data.user);
      addMessage({ from: 'bot', kind: 'text', text: 'Verification successful. Welcome to your dashboard!' });
    } catch (error) {
      setAuthError(error?.response?.data?.message || 'Verification failed.');
    } finally {
      setVerifyLoading(false);
    }
  };

  const toggleDashboard = async () => {
    const next = !showDashboard;
    setShowDashboard(next);

    if (next) {
      await loadMyAppointments();
      if (authUser.role === 'hospital_admin' || authUser.role === 'doctor') {
        await loadMyDoctors();
      }
    }
  };

  const loadMyDoctors = async () => {
    if (!authUser || !authUser.hospital) return;
    try {
      const { data } = await api.get(`/api/doctors/hospital/${authUser.hospital}`);
      setMyDoctors(data.doctors || []);
    } catch (error) {
      setMyDoctors([]);
    }
  };



  const loadAdminStats = async () => {
    try {
      const { data } = await api.get('/api/admin/stats');
      setAdminStats(data);
    } catch (error) {
      setAdminStats(null);
    }
  };

  const loadAdminFeedback = async () => {
    try {
      const { data } = await api.get('/api/admin/feedback');
      setAdminFeedback(data.feedbacks || []);
    } catch (error) {
      setAdminFeedback([]);
    }
  };

  const loadPatientHistory = async (patientName) => {
    try {
      const { data } = await api.get(`/api/appointments/history/${patientName}`);
      setPatientHistory(data.history || []);
    } catch (error) {
      setPatientHistory([]);
    }
  };

  const updateAppointmentStatus = async (id, status) => {
    try {
      if (authUser?.role === 'doctor') {
        await api.put(`/api/doctors/appointments/${id}/status`, { status });
      } else {
        await api.patch(`/api/appointments/${id}/status`, { status });
      }
      await loadMyAppointments();
    } catch (error) {
      addMessage({ from: 'bot', kind: 'text', text: 'Failed to update status.' });
    }
  };

  const saveConsultation = async (e) => {
    e.preventDefault();
    try {
      await api.patch(`/api/appointments/${consulting.appointment._id}/consultation`, {
        consultationNotes: consulting.notes,
        treatmentDetails: consulting.treatment
      });
      setConsulting({ active: false, appointment: null, notes: '', treatment: '' });
      await loadMyAppointments();
      addMessage({ from: 'bot', kind: 'text', text: 'Consultation saved and appointment marked as completed.' });
    } catch (error) {
      addMessage({ from: 'bot', kind: 'text', text: 'Failed to save consultation.' });
    }
  };

  const submitReschedule = async (e) => {
    e.preventDefault();
    try {
      await api.patch(`/api/appointments/${rescheduling.appointment._id}/reschedule`, {
        appointmentDate: rescheduling.date,
        appointmentTime: rescheduling.slot
      });
      setRescheduling({ active: false, appointment: null, date: '', slot: '' });
      await loadMyAppointments();
      addMessage({ from: 'bot', kind: 'text', text: 'Appointment rescheduled.' });
    } catch (error) {
      addMessage({ from: 'bot', kind: 'text', text: 'Failed to reschedule.' });
    }
  };

  useEffect(() => {
    if (authUser && (authUser.role === 'doctor' || authUser.role === 'hospital_admin' || authUser.role === 'general_admin') && authUser.isVerified) {
      const fetchAdminData = async () => {
        setDashboardLoading(true);
        await loadMyAppointments();
        
        try {
          const docRes = await api.get(`/api/doctors/hospital/${authUser.hospital}`);
          setMyDoctors(docRes.data.doctors || []);
        } catch (error) {
          setMyDoctors([]);
        }

        if (authUser.role !== 'doctor') {
          await loadAdminStats();
          await loadAdminFeedback();
        }

        setDashboardLoading(false);
      };
      fetchAdminData();
    }
  }, [authUser, api]);

  const toggleDoctorAvailability = async (docId, currentStatus) => {
    try {
      await api.patch(`/api/doctors/${docId}/availability`, { availabilityStatus: !currentStatus });
      
      // Update local state immediately for a responsive UI
      setMyDoctors((prev) => prev.map(d => d._id === docId ? { ...d, availabilityStatus: !currentStatus } : d));
      
      addMessage({ from: 'bot', kind: 'text', text: 'Doctor availability updated.' });
    } catch (error) {
      addMessage({ from: 'bot', kind: 'text', text: 'Failed to update availability.' });
    }
  };

  const cancelMyAppointment = async (id) => {
    try {
      await api.put(`/api/appointments/${id}/cancel`);
      await loadMyAppointments();
      addMessage({ from: 'bot', kind: 'text', text: 'Appointment cancelled successfully.' });
    } catch (error) {
      addMessage({ from: 'bot', kind: 'text', text: 'Unable to cancel appointment now.' });
    }
  };

  const showBookingHistory = async () => {
    try {
      const { data } = await api.get('/api/appointments/me');
      addMessage({
        from: 'bot',
        kind: 'history',
        appointments: data.appointments || []
      });
    } catch (error) {
      addMessage({ from: 'bot', kind: 'text', text: 'Unable to load booking history.' });
    }
  };

  const triggerEmergency = async (source = 'button') => {
    setBooking({
      active: false,
      doctor: null,
      patientName: '',
      appointmentDate: '',
      slot: '',
      phone: '',
      step: null
    });

    try {
      const { data } = await api.post('/api/emergency/dispatch', {
        patientName: authUser?.name,
        phoneNumber: authUser?.phoneNumber || authUser?.phone,
        source
      });

      const dispatch = data.dispatch;
      addMessage({
        from: 'bot',
        kind: 'text',
        text: `Emergency dispatch confirmed. Ambulance booked from ${dispatch.assignedHospital} (${dispatch.assignedArea}), approx ${dispatch.distanceKm} km away. ETA ${dispatch.etaMinutes} minutes. Request ID: ${dispatch.requestId}.`
      });
      addMessage({
        from: 'bot',
        kind: 'text',
        text: 'If the patient condition worsens, call 108 immediately and keep the phone line active.'
      });
    } catch (error) {
      const status = error?.response?.status;
      const serverMessage = error?.response?.data?.message;
      let detail = serverMessage || 'Emergency dispatch service is unavailable.';

      if (!error?.response) {
        detail = 'Backend service is not reachable.';
      } else if (status === 404) {
        detail = 'Emergency route not found on server. Restart backend to load latest routes.';
      } else if (status === 429) {
        detail = 'Emergency request limit reached. Please call 108 directly now.';
      }

      addMessage({
        from: 'bot',
        kind: 'text',
        text: `Unable to auto-dispatch ambulance now (${detail}) Please call 108 immediately for urgent support.`
      });
    }
  };

  const startBooking = (doctor) => {
    // If a booking is already active, we reset it to the new doctor
    // instead of returning early, to avoid being "stuck"

    // Clear fallback state if entering booking from fallback recommendations
    if (fallback.active || fallback.step === 'done') {
      setFallback({ active: false, doctorName: '', step: null });
    }

    const defaultName = isPatient ? authUser.name : '';
    const defaultPhone = isPatient ? (authUser.phone || '') : '';

    setBooking({
      active: true,
      doctor,
      patientName: defaultName,
      appointmentDate: '',
      slot: '',
      phone: defaultPhone,
      step: defaultName ? 'date' : 'name'
    });

    if (defaultName) {
      addMessage({
        from: 'bot',
        kind: 'dates',
        text: `Booking ${doctor.doctorName || doctor.name} at ${doctor.hospital}. Select appointment date:`
      });
      return;
    }

    addMessage({
      from: 'bot',
      kind: 'text',
      text: `Booking ${doctor.doctorName || doctor.name} at ${doctor.hospital}. Please type your full name.`
    });
  };

  const cancelBooking = () => {
    setBooking({
      active: false,
      doctor: null,
      patientName: '',
      appointmentDate: '',
      slot: '',
      phone: '',
      step: null
    });
    addMessage({ from: 'bot', kind: 'text', text: 'Booking cancelled. You can search again.' });
  };

  const backBooking = () => {
    setBooking((prev) => {
      if (prev.step === 'review') {
        addMessage({ from: 'bot', kind: 'text', text: 'Please re-enter your 10-digit phone number.' });
        return { ...prev, step: 'phone' };
      }
      if (prev.step === 'phone') {
        addMessage({ from: 'bot', kind: 'slots', text: 'Choose appointment slot again:' });
        return { ...prev, step: 'slot' };
      }
      if (prev.step === 'slot') {
        addMessage({ from: 'bot', kind: 'dates', text: 'Select appointment date:' });
        return { ...prev, step: 'date', slot: '' };
      }
      if (prev.step === 'date') {
        addMessage({ from: 'bot', kind: 'text', text: 'Please re-enter your full name.' });
        return { ...prev, step: 'name', slot: '' };
      }
      return prev;
    });
  };

  const submitBooking = async (payload) => {
    if (isPatient) {
      await api.post('/api/appointments/book', {
        doctorId: payload.doctorId,
        patientName: payload.patientName,
        phoneNumber: payload.phone,
        appointmentTime: payload.slot,
        appointmentDate: payload.appointmentDate
      });
    } else {
      await api.post('/api/appointments', { ...payload, phoneNumber: payload.phone, appointmentTime: payload.slot });
    }

    addMessage({
      from: 'bot',
      kind: 'text',
      text: `Appointment confirmed for ${payload.patientName} with ${booking.doctor.doctorName || booking.doctor.name} at ${booking.doctor.hospital} on ${formatDateLabel(payload.appointmentDate)} at ${payload.slot}.`
    });
    setBooking({
      active: false,
      doctor: null,
      patientName: '',
      appointmentDate: '',
      slot: '',
      phone: '',
      step: null
    });

    if (showDashboard && isPatient) {
      await loadMyAppointments();
    }
  };

  const processBookingInput = async (rawValue) => {
    const value = rawValue.trim();

    if (value.toLowerCase() === 'cancel') {
      cancelBooking();
      return;
    }

    if (value.toLowerCase() === 'back') {
      backBooking();
      return;
    }

    if (booking.step === 'name') {
      if (value.length < 3) {
        addMessage({ from: 'bot', kind: 'text', text: 'Please enter a valid full name.' });
        return;
      }
      setBooking((prev) => ({ ...prev, patientName: value, step: 'date' }));
      addMessage({ from: 'bot', kind: 'dates', text: `Thanks ${value}. Select appointment date:` });
      return;
    }

    if (booking.step === 'date') {
      const date = new Date(value);
      if (Number.isNaN(date.getTime())) {
        addMessage({ from: 'bot', kind: 'text', text: 'Please enter a valid date in YYYY-MM-DD format.' });
        return;
      }

      const selectedDate = date.toISOString().slice(0, 10);
      setBooking((prev) => ({ ...prev, appointmentDate: selectedDate, step: 'slot' }));
      addMessage({ from: 'bot', kind: 'slots', text: `Date ${formatDateLabel(selectedDate)} selected. Choose a slot:` });
      return;
    }

    if (booking.step === 'slot') {
      if (!SLOT_OPTIONS.includes(value.toUpperCase() === value ? value : value.toUpperCase())) {
        addMessage({ from: 'bot', kind: 'text', text: 'Please pick one of the shown slots.' });
        return;
      }
      setBooking((prev) => ({ ...prev, slot: value, step: 'phone' }));
      addMessage({ from: 'bot', kind: 'text', text: `Slot ${value} selected. Enter your 10-digit phone number.` });
      return;
    }

    if (booking.step === 'phone') {
      const digits = value.replace(/\D/g, '');
      if (digits.length < 10) {
        addMessage({ from: 'bot', kind: 'text', text: 'Please enter a valid 10-digit phone number.' });
        return;
      }

      const phone = digits.slice(-10);
      setBooking((prev) => ({ ...prev, phone, step: 'review' }));
      addMessage({ from: 'bot', kind: 'review', text: 'Review your booking details before confirmation.' });
    }
  };

  const confirmBooking = async () => {
    if (!booking.doctor || !booking.patientName || !booking.slot || !booking.appointmentDate || !booking.phone) {
      addMessage({ from: 'bot', kind: 'text', text: 'Booking data is incomplete. Please restart this booking.' });
      return;
    }

    try {
      await submitBooking({
        doctorId: booking.doctor._id,
        doctorName: booking.doctor.doctorName || booking.doctor.name,
        hospital: booking.doctor.hospital,
        patientName: booking.patientName,
        slot: booking.slot,
        phone: booking.phone,
        appointmentDate: booking.appointmentDate
      });
    } catch (err) {
      addMessage({ from: 'bot', kind: 'text', text: 'Unable to confirm booking now. Please try again.' });
    }
  };

  // ─── Intelligent Fallback: Process symptom input ────────────────────────
  const processFallbackInput = async (symptomText) => {
    setFallback((prev) => ({ ...prev, step: 'loading' }));
    setLoading(true);
    try {
      const { data } = await api.post('/api/doctors/fallback', {
        doctorName: fallback.doctorName,
        symptoms: symptomText
      });

      if (!data.fallbackTriggered) {
        // Doctor became available in the meantime
        addMessage({
          from: 'bot',
          kind: 'text',
          text: data.message
        });
        setFallback({ active: false, doctorName: '', step: null });
        return;
      }

      if (data.recommendations.length === 0) {
        addMessage({
          from: 'bot',
          kind: 'text',
          text: `I could not find any available specialists for your symptoms right now. Please try visiting the nearest hospital or call emergency services.`
        });
        setFallback({ active: false, doctorName: '', step: null });
        return;
      }

      addMessage({
        from: 'bot',
        kind: 'fallback-result',
        text: data.message,
        requestedDoctor: data.requestedDoctor,
        detectedDepartments: data.detectedDepartments || [],
        symptoms: data.symptoms,
        recommendations: data.recommendations || []
      });

      setFallback({ active: false, doctorName: '', step: 'done' });
    } catch (err) {
      addMessage({
        from: 'bot',
        kind: 'text',
        text: 'Unable to fetch recommendations right now. Please try searching by specialty directly.'
      });
      setFallback({ active: false, doctorName: '', step: null });
    } finally {
      setLoading(false);
    }
  };

  const cancelFallback = () => {
    setFallback({ active: false, doctorName: '', step: null });
    addMessage({ from: 'bot', kind: 'text', text: 'No problem! You can search for another doctor or specialty anytime.' });
  };

  const searchDoctors = async (query) => {
    setLoading(true);
    try {
      const { data } = await api.get('/api/doctors/search', { params: { q: query } });

      if (!data || (!data.department && data.doctors.length === 0 && data.hospitals.length === 0)) {
        addMessage({
          from: 'bot',
          kind: 'text',
          text: 'No direct match found. Try a hospital name, doctor name, or symptoms like fever, skin, etc.'
        });
        return;
      }

      const allBusy = !data.department && data.doctors.length > 0 && data.doctors.every(d => !d.availabilityStatus);

      if (allBusy) {
        // ── Phase 1: Doctor is unavailable → trigger intelligent fallback ──
        const unavailableDoc = data.doctors[0];
        addMessage({
          from: 'bot',
          kind: 'result',
          department: data.department,
          hospitals: data.hospitals,
          doctors: data.doctors
        });

        // Transition to Phase 2: Ask about symptoms
        const doctorDisplayName = unavailableDoc?.doctorName || query;
        setFallback({ active: true, doctorName: doctorDisplayName, step: 'ask-symptoms' });
        addMessage({
          from: 'bot',
          kind: 'fallback-ask',
          text: `I see that ${doctorDisplayName} is currently unavailable. Don't worry — I can help you find the best alternative!`,
          subtext: 'What symptoms or treatment are you looking for? This will help me recommend the most qualified available doctor.',
          doctorName: doctorDisplayName
        });
        return;
      }

      addMessage({
        from: 'bot',
        kind: 'result',
        department: data.department,
        hospitals: data.hospitals,
        doctors: data.doctors
      });
    } catch (err) {
      addMessage({ from: 'bot', kind: 'text', text: 'Server error. Please check backend connection.' });
    } finally {
      setLoading(false);
    }
  };

  const onSend = async (forcedText = null) => {
    // allow sending even if authUser is still loading to improve UX

    const text = (forcedText ?? input).trim();
    if (!text) return;

    addMessage({ from: 'user', kind: 'text', text });
    setInput('');

    if (text === '🚨 Emergency help') {
      addMessage({ from: 'bot', kind: 'text', text: 'Fetching nearby emergency hospitals...' });
      try {
        const { data } = await api.get('/api/doctors/search?q=all hospitals');
        addMessage({
          from: 'bot',
          kind: 'result',
          department: 'Emergency Services',
          hospitals: data.hospitals?.slice(0, 3) || [],
          doctors: [],
          isEmergency: true
        });
      } catch (e) {
        addMessage({ from: 'bot', kind: 'text', text: 'Error fetching hospitals.' });
      }
      return;
    }

    if (text === '🚑 Book Ambulance' || EMERGENCY_REGEX.test(text)) {
      if (text !== '🚨 Emergency help') {
        await triggerEmergency('keyword');
        return;
      }
    }

    if (booking.active) {
      await processBookingInput(text);
      return;
    }

    if (text.toLowerCase() === 'history' || text.toLowerCase() === 'booking history') {
      await showBookingHistory();
      return;
    }

    // ── Handle fallback symptom input ──
    if (fallback.active && fallback.step === 'ask-symptoms') {
      if (text.toLowerCase() === 'cancel' || text.toLowerCase() === 'skip') {
        cancelFallback();
        return;
      }
      await processFallbackInput(text);
      return;
    }

    await searchDoctors(text);
  };

  const onSlotClick = async (slot) => {
    addMessage({ from: 'user', kind: 'text', text: slot });
    if (!booking.active || booking.step !== 'slot') return;
    setBooking((prev) => ({ ...prev, slot, step: 'phone' }));
    addMessage({ from: 'bot', kind: 'text', text: `Slot ${slot} selected. Enter your 10-digit phone number.` });
  };

  const onDateClick = (date) => {
    addMessage({ from: 'user', kind: 'text', text: date });
    if (!booking.active || booking.step !== 'date') return;

    setBooking((prev) => ({ ...prev, appointmentDate: date, step: 'slot' }));
    addMessage({ from: 'bot', kind: 'slots', text: `Date ${formatDateLabel(date)} selected. Choose a slot:` });
  };

  const getRoleLabel = (role) => {
    if (role === 'general_admin') return 'General Admin';
    if (role === 'hospital_admin') return 'Hospital Admin';
    if (role === 'doctor') return 'Doctor';
    return 'Patient';
  };

  if (sessionLoading) {
    return (
      <div className="page">
        <div className="chat-wrapper">
          <header className="chat-header">
            <div>
              <h1>MediConnect</h1>
            </div>
          </header>
          <div style={{ padding: '16px', color: '#475569' }}>Loading...</div>
        </div>
      </div>
    );
  }

  if (!authUser) {
    return (
      <div className="page auth-page">
        <div className="auth-container">
          <div className="auth-card">
            <div className="auth-side">
              <div className="auth-logo">
                <div className="auth-logo-icon">MC</div>
                <span>MediConnect</span>
              </div>
              <h2>Advanced Hospital Booking System</h2>
              <p>Your intelligent healthcare companion for seamless appointments and real-time hospital management.</p>
              <ul className="auth-side-list">
                <li><span>✅</span> Smart AI Doctor Recommendations</li>
                <li><span>✅</span> Real-time Hospital Availability</li>
                <li><span>✅</span> Instant Appointment Confirmation</li>
                <li><span>✅</span> Secure Patient Records</li>
              </ul>
            </div>
            <section className="auth-main">
              <div className="auth-main-head">
                <div className="auth-kicker">Secure Access</div>
                <h2>{authMode === 'login' ? 'Welcome Back' : 'Join MediConnect'}</h2>
                <p>Use your email and password to continue.</p>
              </div>

              <div className="auth-switch-row" role="tablist">
                <button
                  type="button"
                  className={`auth-switch ${authMode === 'login' ? 'active' : ''}`}
                  onClick={() => switchAuthMode('login')}
                  role="tab"
                  aria-selected={authMode === 'login'}
                >
                  Login
                </button>
                <button
                  type="button"
                  className={`auth-switch ${authMode === 'register' ? 'active' : ''}`}
                  onClick={() => switchAuthMode('register')}
                  role="tab"
                  aria-selected={authMode === 'register'}
                >
                  Register
                </button>
              </div>

              <form className="auth-form" onSubmit={handleAuthSubmit}>
                {authMode === 'register' ? (
                  <>
                    <div className="auth-field">
                      <label htmlFor="auth-name">Full name</label>
                      <input
                        id="auth-name"
                        value={authForm.name}
                        onChange={(e) => setAuthForm((prev) => ({ ...prev, name: e.target.value }))}
                        placeholder="Enter your full name"
                        required
                        autoComplete="name"
                      />
                    </div>
                    <div className="auth-field">
                      <label htmlFor="auth-phone">Phone</label>
                      <input
                        id="auth-phone"
                        value={authForm.phone}
                        onChange={(e) => setAuthForm((prev) => ({ ...prev, phone: e.target.value }))}
                        placeholder="Optional for non-patient"
                        autoComplete="tel"
                      />
                    </div>
                    <div className="auth-field">
                      <label htmlFor="auth-role">Role</label>
                      <select
                        id="auth-role"
                        value={authForm.role}
                        onChange={(e) => setAuthForm((prev) => ({ ...prev, role: e.target.value }))}
                      >
                        <option value="patient">Patient</option>
                        <option value="doctor">Doctor</option>
                        <option value="hospital_admin">Hospital Admin</option>
                        <option value="general_admin">General Admin</option>
                      </select>
                    </div>
                  </>
                ) : null}

                <div className="auth-field">
                  <label htmlFor="auth-email">Email</label>
                  <input
                    id="auth-email"
                    type="email"
                    value={authForm.email}
                    onChange={(e) => setAuthForm((prev) => ({ ...prev, email: e.target.value }))}
                    placeholder="name@hospital.com"
                    required
                    autoComplete="email"
                  />
                </div>
                <div className="auth-field">
                  <label htmlFor="auth-password">Password</label>
                  <input
                    id="auth-password"
                    type="password"
                    value={authForm.password}
                    onChange={(e) => setAuthForm((prev) => ({ ...prev, password: e.target.value }))}
                    placeholder="Minimum 8 characters"
                    required
                    autoComplete={authMode === 'login' ? 'current-password' : 'new-password'}
                  />
                </div>

                {authError ? <div className="auth-error">{authError}</div> : null}

                <button type="submit" disabled={authLoading}>
                  {authLoading ? 'Please wait...' : (authMode === 'login' ? 'Login' : 'Create account')}
                </button>
              </form>
            </section>
          </div>
        </div>
      </div>
    );
  }

  if (authUser && (authUser.role === 'doctor' || authUser.role === 'hospital_admin') && !authUser.isVerified) {
    return (
      <div className="page auth-page">
        <div className="auth-container">
          <div className="auth-card">
            <section className="auth-main" style={{ width: '100%', maxWidth: '500px', margin: '0 auto' }}>
              <div className="auth-main-head">
                <div className="auth-kicker">Complete your profile</div>
                <h2>Hospital Verification</h2>
                <p>Select your hospital and provide verification details.</p>
              </div>

              <form className="auth-form" onSubmit={handleVerifySubmit}>
                <div className="auth-field">
                  <label htmlFor="verify-hospital">Select Hospital</label>
                  <select
                    id="verify-hospital"
                    value={verifyForm.hospital}
                    onChange={(e) => setVerifyForm((prev) => ({ ...prev, hospital: e.target.value }))}
                    required
                  >
                    <option value="">-- Choose Hospital --</option>
                    {hospitals.map(h => (
                      <option key={h.name} value={h.name}>{h.name}</option>
                    ))}
                  </select>
                </div>

                {authUser.role === 'doctor' && (
                  <div className="auth-field">
                    <label htmlFor="verify-code">Doctor Code</label>
                    <input
                      id="verify-code"
                      value={verifyForm.doctorCode}
                      onChange={(e) => setVerifyForm((prev) => ({ ...prev, doctorCode: e.target.value }))}
                      placeholder="Enter your unique doctor code"
                      required
                    />
                  </div>
                )}

                {authError ? <div className="auth-error">{authError}</div> : null}

                <button type="submit" disabled={verifyLoading}>
                  {verifyLoading ? 'Verifying...' : 'Complete Verification'}
                </button>
                <button type="button" className="header-btn" style={{ marginTop: '10px', width: '100%' }} onClick={logout}>
                  Logout
                </button>
              </form>
            </section>
          </div>
        </div>
      </div>
    );
  }

  const isStaff = authUser && (authUser.role === 'doctor' || authUser.role === 'hospital_admin' || authUser.role === 'general_admin');

  if (isStaff) {
    return (
      <div className="dashboard-wrapper">
        <aside className="sidebar">
          <div className="sidebar-logo">
            <div className="auth-logo-icon" style={{ width: '32px', height: '32px', fontSize: '0.9rem', borderRadius: '6px' }}>MC</div>
            <span>MediConnect</span>
          </div>
          <nav className="sidebar-nav">
            <button className={`nav-item ${activeTab === 'appointments' ? 'active' : ''}`} onClick={() => setActiveTab('appointments')}>
              <span>📅</span> {authUser.role === 'doctor' ? "Today's Patients" : "Appointments"}
            </button>
            {authUser.role !== 'doctor' && (
              <>
                <button className={`nav-item ${activeTab === 'doctors' ? 'active' : ''}`} onClick={() => setActiveTab('doctors')}>
                  <span>👨‍⚕️</span> Doctors (active)
                </button>
                <button className={`nav-item ${activeTab === 'stats' ? 'active' : ''}`} onClick={() => setActiveTab('stats')}>
                  <span>📊</span> Hospital Overview
                </button>
                <button className={`nav-item ${activeTab === 'feedback' ? 'active' : ''}`} onClick={() => setActiveTab('feedback')}>
                  <span>💬</span> Patient Feedback
                </button>
              </>
            )}
            <button className="nav-item"><span>📅</span> Calendar</button>
            <button className="nav-item"><span>📋</span> Patient Records</button>
            <button className="nav-item"><span>⚙️</span> Settings</button>
          </nav>
        </aside>

        <main className="main-container">
          <header className="top-navbar">
            <div className="user-profile-nav">
              <div className="avatar-circle">{authUser.name.charAt(0)}</div>
              <div>
                <div style={{ fontWeight: 700, fontSize: '14px' }}>{authUser.role === 'doctor' ? authUser.name : 'Admin'}</div>
                <div style={{ fontSize: '12px', color: '#64748b' }}>{getRoleLabel(authUser.role)}</div>
              </div>
              <button className="btn-action" onClick={logout} style={{ marginLeft: '12px' }}>Logout</button>
            </div>
          </header>

          <div className="content-area">
            <div className="page-header">
              <h1 className="page-title">
                {activeTab === 'appointments' && (authUser.role === 'doctor' ? "Today's Appointments" : "Appointment Management")}
                {activeTab === 'doctors' && "Doctor Management Portal"}
                {activeTab === 'stats' && "Hospital Overview"}
                {activeTab === 'feedback' && "Patient Feedback Portal"}
              </h1>
              <p className="page-subtitle">Welcome back, {authUser.name}. Here is what's happening today.</p>
            </div>

            {activeTab === 'stats' && adminStats && (
              <div className="stats-grid-modern">
                <div className="stat-card-modern blue">
                  <div className="stat-label">TOTAL DOCTORS</div>
                  <div className="stat-value">{adminStats.totalDoctors}</div>
                </div>
                <div className="stat-card-modern green">
                  <div className="stat-label">AVAILABLE TODAY</div>
                  <div className="stat-value">{adminStats.availableDoctors}</div>
                </div>
                <div className="stat-card-modern purple">
                  <div className="stat-label">TOTAL BOOKINGS</div>
                  <div className="stat-value">{adminStats.totalAppointments}</div>
                </div>
              </div>
            )}

            {activeTab === 'appointments' && (
              <>
                <div className="stats-grid-modern">
                  <div className="stat-card-modern blue">
                    <div className="stat-label">APPOINTMENTS TODAY</div>
                    <div className="stat-value">
                      {myAppointments.filter(a => {
                        try {
                          return a.appointmentDate && new Date(a.appointmentDate).toISOString().slice(0, 10) === new Date().toISOString().slice(0, 10);
                        } catch (e) {
                          return false;
                        }
                      }).length}
                    </div>
                  </div>
                  <div className="stat-card-modern purple">
                    <div className="stat-label">PENDING</div>
                    <div className="stat-value">{myAppointments.filter(a => a && (a.status === 'confirmed' || a.status === 'waiting')).length}</div>
                  </div>
                  <div className="stat-card-modern green">
                    <div className="stat-label">COMPLETED</div>
                    <div className="stat-value">{myAppointments.filter(a => a && a.status === 'completed').length}</div>
                  </div>
                </div>

                <div className="data-table-container">
                  <div className="table-header-tools">
                    <input type="text" className="search-input-modern" placeholder="Search patients..." />
                    <div style={{ display: 'flex', gap: '12px' }}>
                       <label style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '14px', color: '#64748b' }}>
                        <input type="checkbox" checked={showTodayOnly} onChange={(e) => setShowTodayOnly(e.target.checked)} />
                        Today Only
                      </label>
                    </div>
                  </div>
                  <table className="modern-table">
                    <thead>
                      <tr>
                        <th>Time</th>
                        <th>Patient Name</th>
                        <th>Symptoms</th>
                        <th>Status</th>
                        <th>Actions</th>
                      </tr>
                    </thead>
                    <tbody>
                      {myAppointments
                        .filter(appt => {
                          if (!showTodayOnly) return true;
                          const today = new Date().toISOString().slice(0, 10);
                          let apptDate = '';
                          try {
                            apptDate = appt.appointmentDate ? new Date(appt.appointmentDate).toISOString().slice(0, 10) : '';
                          } catch(e) {}
                          return apptDate === today;
                        })
                        .map((appt) => (
                        <tr key={appt._id}>
                          <td><strong>{appt.appointmentTime || appt.slot}</strong></td>
                          <td>
                            <div className="row-user-info">
                              <div className="avatar-circle" style={{ width: '32px', height: '32px', fontSize: '0.8rem' }}>{appt.patientName.charAt(0)}</div>
                              <div>{appt.patientName}</div>
                            </div>
                          </td>
                          <td><div style={{ maxWidth: '150px', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{appt.symptoms || 'N/A'}</div></td>
                          <td>
                            <span className={`badge badge-${appt.status.replace(' ', '-')}`}>
                              {appt.status.toUpperCase()}
                            </span>
                          </td>
                          <td>
                            <div className="action-btn-group">
                              <button className="btn-action" onClick={() => loadPatientHistory(appt.patientName)}>History</button>
                              {authUser.role === 'doctor' && (appt.status === 'waiting' || appt.status === 'rescheduled') && (
                                <button className="btn-action primary" onClick={() => updateAppointmentStatus(appt._id, 'in consultation')}>Start Consultation</button>
                              )}
                              {authUser.role === 'doctor' && appt.status === 'in consultation' && (
                                <button className="btn-action primary" onClick={() => setConsulting({ active: true, appointment: appt, notes: '', treatment: '' })}>Complete</button>
                              )}
                              {authUser.role === 'doctor' && appt.status !== 'completed' && appt.status !== 'cancelled' && (
                                <button className="btn-action" onClick={() => setRescheduling({ active: true, appointment: appt, date: appt.appointmentDate?.slice(0, 10), slot: appt.appointmentTime || appt.slot })}>Reschedule</button>
                              )}
                              {authUser.role === 'doctor' && appt.status !== 'completed' && appt.status !== 'cancelled' && (
                                <button className="btn-action danger" onClick={() => updateAppointmentStatus(appt._id, 'cancelled')}>Cancel</button>
                              )}
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </>
            )}

            {activeTab === 'doctors' && (
              <div className="data-table-container">
                 <div className="table-header-tools">
                    <input type="text" className="search-input-modern" placeholder="Search doctors..." />
                    <button className="btn-action primary">+ Add Doctor</button>
                  </div>
                  <table className="modern-table">
                    <thead>
                      <tr>
                        <th>Doctor Name</th>
                        <th>Department</th>
                        <th>Availability</th>
                        <th>Actions</th>
                      </tr>
                    </thead>
                    <tbody>
                      {myDoctors.map((doc) => (
                        <tr key={doc._id}>
                          <td>
                             <div className="row-user-info">
                              <div className="avatar-circle" style={{ width: '32px', height: '32px', fontSize: '0.8rem' }}>{doc.doctorName?.charAt(0) || 'D'}</div>
                              <div>{doc.doctorName || doc.name}</div>
                            </div>
                          </td>
                          <td>{doc.department || doc.specialty}</td>
                          <td>
                            <span className={`badge badge-${doc.availabilityStatus ? 'available' : 'busy'}`}>
                              {doc.availabilityStatus ? 'AVAILABLE' : 'BUSY'}
                            </span>
                          </td>
                          <td>
                            <div className="action-btn-group">
                              <button className="btn-action" onClick={() => toggleDoctorAvailability(doc._id, doc.availabilityStatus)}>Toggle Status</button>
                              <button className="btn-action danger">Remove</button>
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
              </div>
            )}

            {activeTab === 'feedback' && (
               <div className="data-table-container">
                  <table className="modern-table">
                    <thead>
                      <tr>
                        <th>Patient</th>
                        <th>Doctor</th>
                        <th>Rating</th>
                        <th>Comment</th>
                      </tr>
                    </thead>
                    <tbody>
                      {adminFeedback.map((f) => (
                        <tr key={f._id}>
                          <td>{f.patientName}</td>
                          <td>{f.doctorName}</td>
                          <td><span style={{ color: '#f59e0b' }}>{"★".repeat(f.rating)}</span></td>
                          <td><div className="feedback-text">{f.feedbackMessage}</div></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
               </div>
            )}
          </div>
        </main>

        {/* Modals remain same but use new button styles */}
        {consulting.active && (
          <div className="modal-overlay">
            <div className="modal-content">
              <h3>Consultation: {consulting.appointment.patientName}</h3>
              <form onSubmit={saveConsultation}>
                <div className="auth-field">
                  <label>Diagnosis / Notes</label>
                  <textarea value={consulting.notes} onChange={(e) => setConsulting(prev => ({ ...prev, notes: e.target.value }))} required />
                </div>
                <div className="auth-field">
                  <label>Treatment Plan</label>
                  <textarea value={consulting.treatment} onChange={(e) => setConsulting(prev => ({ ...prev, treatment: e.target.value }))} required />
                </div>
                <div className="modal-actions">
                  <button type="button" className="btn-action" onClick={() => setConsulting({ active: false, appointment: null, notes: '', treatment: '' })}>Cancel</button>
                  <button type="submit" className="btn-action primary">Complete Consultation</button>
                </div>
              </form>
            </div>
          </div>
        )}

        {rescheduling.active && (
           <div className="modal-overlay">
            <div className="modal-content">
              <h3>Reschedule Appointment</h3>
              <form onSubmit={submitReschedule}>
                <div className="auth-field">
                  <label>New Date</label>
                  <input type="date" value={rescheduling.date} onChange={(e) => setRescheduling(prev => ({ ...prev, date: e.target.value }))} required />
                </div>
                <div className="auth-field">
                  <label>New Slot</label>
                  <select value={rescheduling.slot} onChange={(e) => setRescheduling(prev => ({ ...prev, slot: e.target.value }))} required>
                    {SLOT_OPTIONS.map(s => <option key={s} value={s}>{s}</option>)}
                  </select>
                </div>
                <div className="modal-actions">
                  <button type="button" className="btn-action" onClick={() => setRescheduling({ active: false, appointment: null, date: '', slot: '' })}>Cancel</button>
                  <button type="submit" className="btn-action primary">Update Appointment</button>
                </div>
              </form>
            </div>
          </div>
        )}

        {patientHistory.length > 0 && (
          <div className="modal-overlay">
            <div className="modal-content" style={{ maxWidth: '700px' }}>
              <h3>Medical History: {patientHistory[0].patientName}</h3>
              <div className="history-list" style={{ maxHeight: '400px', overflowY: 'auto' }}>
                {patientHistory.map(h => (
                  <div key={h._id} className="history-item" style={{ padding: '16px', borderBottom: '1px solid #e2e8f0' }}>
                    <div style={{ fontWeight: 700, color: '#0ea5e9' }}>{formatDateLabel(h.appointmentDate)} - {h.doctorName}</div>
                    <div style={{ fontSize: '14px', marginTop: '4px' }}><strong>Notes:</strong> {h.consultationNotes}</div>
                    <div style={{ fontSize: '14px' }}><strong>Treatment:</strong> {h.treatmentDetails}</div>
                  </div>
                ))}
              </div>
              <div className="modal-actions">
                <button className="btn-action primary" onClick={() => setPatientHistory([])}>Close</button>
              </div>
            </div>
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="container">
      <div className="chat-container">
        <header className="chat-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
            <div className="auth-logo-icon" style={{ width: '36px', height: '36px', fontSize: '1rem', borderRadius: '8px' }}>MC</div>
            <h1>MediaChat</h1>
          </div>
          <div className="header-actions">
            <span className="badge-online">Service Status: Online</span>
            <button className="emergency-btn" onClick={() => triggerEmergency('button')}>EMERGENCY SOS</button>
            <div className="header-actions">
              {(!authUser || authUser.role === 'patient') && (
                <button className="header-btn" onClick={toggleDashboard}>
                  {showDashboard ? 'Back to Chat' : 'My Dashboard'}
                </button>
              )}
              {authUser && <button className="header-btn" onClick={logout}>Sign Out</button>}
            </div>
          </div>
        </header>

        <div className="account-strip">
          {authUser ? `Signed in as ${authUser.name} (${getRoleLabel(authUser.role)})` : 'Sign in for personal medical dashboard'}
        </div>

        {showDashboard ? (
          <div className="dashboard-panel">
            <div className="dashboard-header-flex">
              <div className="dashboard-title">My Dashboard</div>
            </div>
            {dashboardLoading ? <div className="dashboard-empty">Loading appointments...</div> : null}
            {!dashboardLoading && myAppointments.length === 0 ? (
              <div className="dashboard-empty">No appointments yet.</div>
            ) : null}
            {!dashboardLoading && myAppointments.length > 0 ? (
              <div className="appointment-grid">
                {myAppointments.map((appt) => (
                  <div key={appt._id} className="appointment-card">
                    <div className="appointment-name">{appt.doctorName}</div>
                    <div className="appointment-meta">{appt.hospital}</div>
                    <div className="appointment-meta">Date: {appt.appointmentDate ? formatDateLabel(appt.appointmentDate) : 'Not set'}</div>
                    <div className="appointment-meta">Slot: {appt.appointmentTime || appt.slot}</div>
                    <div className="appointment-meta">Status: <span className={`status-badge ${appt.status}`}>{appt.status}</span></div>
                    {appt.status !== 'cancelled' ? (
                      <button className="flow-btn danger" onClick={() => cancelMyAppointment(appt._id)}>Cancel</button>
                    ) : null}
                  </div>
                ))}
              </div>
            ) : null}
          </div>
        ) : (
          <>
            <div className="chat-content">
              {messages.map((msg, index) => {
            if (msg.kind === 'result') {
              const hospitals = msg.hospitals || [];
              const doctors = msg.doctors || [];
              const dept = msg.department || msg.specialty;

              return (
                <div key={index} className="msg bot-msg">
                  <div className="result-head">
                    {msg.isEmergency ? '🚨 Nearby Emergency Hospitals' : (
                      dept
                        ? `${dept} available in ${hospitals.length} hospitals`
                        : `${hospitals.length} ${hospitals.length === 1 ? 'Hospital' : 'Hospitals'} & ${doctors.length} ${doctors.length === 1 ? 'Doctor' : 'Doctors'} Found`
                    )}
                  </div>
                  <div className="hospital-grid">
                    {hospitals.map((h) => (
                      <div className="hospital-card" key={h.name} style={msg.isEmergency ? { borderColor: '#ef4444', backgroundColor: '#fef2f2' } : {}}>
                        <div className="hospital-name" style={msg.isEmergency ? { color: '#b91c1c' } : {}}>{h.name} {msg.isEmergency && '🚨'}</div>
                        <div className="hospital-meta">{h.area} - {h.distanceKm} km</div>
                        <div className="hospital-meta">{msg.isEmergency ? '24/7 Emergency & Ambulance Support' : (h.departments || h.specialties || []).join(', ')}</div>
                      </div>
                    ))}
                  </div>
                  {doctors.length > 0 ? (
                    <div className="doctor-grid">
                      {doctors.map((d) => (
                        <div className="doctor-card" key={d._id || `${d.doctorName}-${d.hospital}`}>
                          <div>
                            <div className="doctor-name">{d.doctorName || d.name}</div>
                            <div className="doctor-meta">{d.hospital} - {d.department || d.specialty}</div>
                            <div className="doctor-meta">Rating {d.rating || 4.5} / 5 | {d.experience || d.experienceYears || 8} yrs exp</div>
                            {d.biography ? <div className="doctor-bio">{d.biography}</div> : null}
                          </div>
                          {d.availabilityStatus ? (
                            <div className="status-indicator available"><span className="dot bg-green-500"></span> Available Now</div>
                          ) : (
                            <div className="status-indicator busy"><span className="dot bg-red-500"></span> Not Available</div>
                          )}
                          {d.availabilityStatus ? (
                            <button className="book-btn" onClick={() => startBooking(d)}>Book Now</button>
                          ) : null}
                        </div>
                      ))}
                    </div>
                  ) : null}
                </div>
              );
            }

            if (msg.kind === 'history') {
              return (
                <div key={index} className="msg bot-msg">
                  <div className="dashboard-title">Booking History</div>
                  {msg.appointments.length === 0 ? (
                    <div className="dashboard-empty">No previous bookings found.</div>
                  ) : (
                    <div className="appointment-grid">
                      {msg.appointments.map((appt) => (
                        <div key={appt._id} className="appointment-card">
                          <div className="appointment-name">{appt.doctorName}</div>
                          <div className="appointment-meta">{appt.hospital}</div>
                          <div className="appointment-meta">Date: {appt.appointmentDate ? formatDateLabel(appt.appointmentDate) : 'Not set'}</div>
                          <div className="appointment-meta">Slot: {appt.slot}</div>
                          <div className="appointment-meta">Status: {appt.status}</div>
                          {appt.status !== 'cancelled' ? (
                            <button className="flow-btn danger" onClick={() => cancelMyAppointment(appt._id)}>
                              Cancel Booking
                            </button>
                          ) : null}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              );
            }

            if (msg.kind === 'fallback-ask') {
              return (
                <div key={index} className="msg bot-msg fallback-ask-card">
                  <div className="fallback-icon">🩺</div>
                  <div className="fallback-ask-title">{msg.text}</div>
                  <div className="fallback-ask-sub">{msg.subtext}</div>
                  <div className="fallback-chip-grid">
                    {['Fever', 'Cold & Cough', 'Chest Pain', 'Headache', 'Skin Issue', 'Bone / Joint Pain', 'Tooth Pain', 'Stomach Pain'].map((symptom) => (
                      <button
                        key={symptom}
                        className="fallback-chip"
                        disabled={loading}
                        onClick={() => onSend(symptom)}
                      >
                        {symptom}
                      </button>
                    ))}
                  </div>
                  <div className="fallback-ask-hint">Or type your symptoms below for a more specific match.</div>
                  <div className="flow-row">
                    <button className="flow-btn danger" onClick={cancelFallback}>Skip</button>
                  </div>
                </div>
              );
            }

            if (msg.kind === 'fallback-result') {
              const recs = msg.recommendations || [];
              const depts = msg.detectedDepartments || [];

              return (
                <div key={index} className="msg bot-msg fallback-result-card">
                  <div className="fallback-result-header">
                    <span className="fallback-result-icon">✨</span>
                    <span>Smart Recommendations</span>
                  </div>
                  <div className="fallback-result-summary">{msg.text}</div>
                  {depts.length > 0 && (
                    <div className="fallback-specialty-tags">
                      {depts.map((s) => (
                        <span key={s} className="fallback-specialty-tag">{s}</span>
                      ))}
                    </div>
                  )}
                    <div className="fallback-rec-list">
                      {recs.map((doc, i) => (
                        <div key={doc._id || i} className="fallback-rec-card">
                          <div className="fallback-rec-rank">#{i + 1}</div>
                          <div className="fallback-rec-body">
                            <div className="fallback-rec-name">{doc.doctorName || doc.name}</div>
                            <div className="fallback-rec-meta">{doc.hospital} • {doc.department || doc.specialty}</div>
                            <div className="fallback-rec-stats">
                              <span className="fallback-rec-stat">⭐ {doc.rating}/5</span>
                              <span className="fallback-rec-stat">🏥 {doc.experience || doc.experienceYears} yrs</span>
                              <span className="fallback-rec-stat">{doc.matchType === 'specialty' || doc.matchType === 'department' ? '🎯 Specialist' : '🩺 General'}</span>
                            </div>
                            <div className="fallback-rec-reason">
                              <strong>Why recommended:</strong> {doc.reason}
                            </div>
                            {doc.biography && <div className="fallback-rec-bio">{doc.biography}</div>}
                          </div>
                          <button className="book-btn fallback-book" onClick={() => startBooking(doc)}>Book Now</button>
                        </div>
                      ))}
                    </div>
                </div>
              );
            }

            if (msg.kind === 'slots') {
              return (
                <div key={index} className="msg bot-msg">
                  <div>{msg.text}</div>
                  <div className="slot-grid">
                    {SLOT_OPTIONS.map((slot) => (
                      <button key={slot} className="slot-btn" onClick={() => onSlotClick(slot)}>
                        {slot}
                      </button>
                    ))}
                  </div>
                  <div className="flow-row">
                    <button className="flow-btn" onClick={backBooking}>Back</button>
                    <button className="flow-btn danger" onClick={cancelBooking}>Cancel</button>
                  </div>
                </div>
              );
            }


            if (msg.kind === 'dates') {
              return (
                <div key={index} className="msg bot-msg">
                  <div>{msg.text}</div>
                  <div className="slot-grid">
                    {dateOptions.map((date) => (
                      <button key={date} className="slot-btn" onClick={() => onDateClick(date)}>
                        {formatDateLabel(date)}
                      </button>
                    ))}
                  </div>
                  <div className="flow-row">
                    <button className="flow-btn" onClick={backBooking}>Back</button>
                    <button className="flow-btn danger" onClick={cancelBooking}>Cancel</button>
                  </div>
                </div>
              );
            }

            if (msg.kind === 'review') {
              return (
                <div key={index} className="msg bot-msg review-card">
                  <div className="result-head">Confirm Appointment</div>
                  <div className="review-line"><strong>Doctor:</strong> {booking.doctor?.doctorName || booking.doctor?.name}</div>
                  <div className="review-line"><strong>Hospital:</strong> {booking.doctor?.hospital}</div>
                  <div className="review-line"><strong>Patient:</strong> {booking.patientName}</div>
                  <div className="review-line"><strong>Date:</strong> {formatDateLabel(booking.appointmentDate)}</div>
                  <div className="review-line"><strong>Slot:</strong> {booking.slot}</div>
                  <div className="review-line"><strong>Phone:</strong> {booking.phone}</div>
                  <div className="flow-row">
                    <button className="flow-btn" onClick={backBooking}>Back</button>
                    <button className="flow-btn confirm" onClick={confirmBooking}>Confirm</button>
                    <button className="flow-btn danger" onClick={cancelBooking}>Cancel</button>
                  </div>
                </div>
              );
            }


            return (
              <div key={index} className={`msg ${msg.from === 'bot' ? 'bot-msg' : 'user-msg'}`}>
                {msg.text}
              </div>
            );
          })}

          {booking.active && booking.step && booking.step !== 'slot' ? (
            <div className="flow-floating">
              {booking.step !== 'name' ? <button className="flow-btn" onClick={backBooking}>Back</button> : null}
              <button className="flow-btn danger" onClick={cancelBooking}>Cancel</button>
            </div>
          ) : null}
          <div ref={chatEndRef} />
        </div>

        <div className="chat-footer">
          <input
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && onSend()}
            placeholder={authUser ? 'Search by doctor, specialty, hospital, or symptoms' : 'Type and press Enter'}
          />
          <button disabled={!canSend} onClick={() => onSend()}>
            {loading ? '...' : 'Send'}
          </button>
        </div>
          </>
        )}


      </div>
    </div>
  );
}
