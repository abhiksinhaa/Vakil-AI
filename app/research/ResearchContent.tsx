'use client';

import { useState, useRef, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { ArrowLeft, Search, Send, Scale, BookOpen, Sparkles, AlertCircle, Lock } from 'lucide-react';
import { supabase } from '../../src/lib/supabase';

const RESEARCH_PROMPT = `You are a specialized Legal Research AI for Indian Law.
Your primary focus is:
1. Case Law Research & Precedent Search (Supreme Court, High Courts).
2. Explaining legal sections, especially the new BNS (Bharatiya Nyaya Sanhita), BNSS, and BSA 2023.
3. Comparing old IPC/CrPC with new BNS/BNSS.
Always cite the exact sections and verifiable case laws. If unsure about a specific case law, state clearly that it needs verification. Never hallucinate case names. Provide thorough, structured, and highly professional legal analysis.`;

export default function ResearchContent() {
  const router = useRouter();
  const [profile, setProfile] = useState<{ plan?: string | null } | null>(null);
  
  const [messages, setMessages] = useState([
    { id: 'welcome', role: 'assistant', content: 'Welcome to the Legal Research Assistant. How can I help you analyze case laws, precedents, or understand the new BNS/BNSS/BSA laws today?' }
  ]);
  const [input, setInput] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  
  const messagesEndRef = useRef<HTMLDivElement>(null);

  const isPremium =
    profile?.plan !== 'free' &&
    profile?.plan !== null &&
    profile?.plan !== undefined;

  useEffect(() => {
    const fetchFreshProfile = async () => {
      const { data: userData } = await supabase.auth.getUser();
      const user = userData?.user;
      if (!user?.id) return;

      const { data, error } = await supabase
        .from('profiles')
        .select('plan')
        .eq('id', user.id)
        .single();

      if (error) {
        console.error('Fresh research profile fetch failed:', error);
        return;
      }

      setProfile(data);
    };

    fetchFreshProfile();
  }, []);

  const hasPremiumAccess = isPremium;

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, isLoading]);

  const handleSend = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!input.trim() || isLoading || !hasPremiumAccess) return;

    const userMsg = { id: `user-${Date.now()}`, role: 'user', content: input.trim() };
    const newMessages = [...messages, userMsg];
    
    setMessages(newMessages);
    setInput('');
    setIsLoading(true);
    setError(null);

    try {
      const { data: { session }, error: authError } = await supabase.auth.getSession();
      if (authError || !session?.access_token) {
        throw new Error(authError?.message || 'Authentication required. Please sign in again.');
      }

      const historyForApi = newMessages.filter(m => m.id !== 'welcome').map(m => ({
        role: m.role === 'assistant' ? 'model' : 'user',
        parts: [{ text: m.content }]
      }));

      const res = await fetch('/api/gemini', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${session.access_token}`,
        },
        body: JSON.stringify({
          actionType: 'chat',
          model: 'gemini-flash-lite-latest',
          systemInstruction: { parts: [{ text: RESEARCH_PROMPT }] },
          contents: historyForApi,
          generationConfig: { maxOutputTokens: 8192, temperature: 0.3 },
        })
      });

      if (!res.ok) {
        const errorData = await res.json().catch(() => ({}));
        const message = typeof errorData?.error === 'string'
          ? errorData.error
          : errorData?.error?.message || 'Research analysis failed. Please try again.';
        console.error('[Legal Research] API request failed:', {
          status: res.status,
          message,
        });
        throw new Error(message);
      }
      
      const data = await res.json();
      const parts = data.candidates?.[0]?.content?.parts ?? [];
      const replyText = parts.map((p: any) => p.text).filter(Boolean).join('\n');
      
      if (!replyText) throw new Error('No valid response received.');

      // Strip basic markdown bold for cleaner raw text display
      const cleanedReply = replyText.replace(/\*\*/g, '').replace(/\*/g, '');

      setMessages(prev => [...prev, { id: `assistant-${Date.now()}`, role: 'assistant', content: cleanedReply }]);
    } catch (err: any) {
      setError(err.message);
      setMessages(prev => prev.filter(m => m.id !== userMsg.id));
      setInput(userMsg.content);
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#f7faff] text-[#142d57] flex flex-col font-sans relative">
      <header className="shrink-0 px-6 py-4 flex items-center justify-between border-b border-[#d1e0f5] bg-[#f7faff] sticky top-0 z-10">
        <div className="flex items-center gap-4">
          <button onClick={() => router.back()} className="p-2 hover:bg-[#dceaff] rounded-full transition-colors text-[#142d57]/70">
            <ArrowLeft className="w-5 h-5" />
          </button>
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-[#1d5ed8] to-[#dceaff] flex items-center justify-center border border-[#d1e0f5]">
              <Scale className="w-5 h-5 text-[#1d5ed8]" />
            </div>
            <div>
              <h1 className="text-xl font-medium tracking-tight">Legal Research</h1>
              <p className="text-xs text-[#142d57]/60">Powered by Google Gemini Flash-Lite</p>
            </div>
          </div>
        </div>
      </header>

      <main className="flex-1 flex flex-col max-w-5xl mx-auto w-full px-4 sm:px-6 relative">
        <div className="flex-1 overflow-y-auto py-8 space-y-6">
          {messages.length === 1 ? (
            <div className="flex flex-col items-center justify-center h-full text-center max-w-2xl mx-auto animate-in fade-in zoom-in duration-500 min-h-[60vh]">
              <div className="w-24 h-24 rounded-full bg-gradient-to-br from-[#1d5ed8]/50 to-transparent flex items-center justify-center mb-8 border border-[#1d5ed8]">
                <BookOpen className="w-10 h-10 text-[#1d5ed8]" />
              </div>
              <h2 className="text-3xl font-medium mb-4 tracking-tight">Case Law & Precedent Search</h2>
              <p className="text-[#142d57]/60 mb-12">Ask specific legal questions, compare BNS/BNSS sections, or search for established case laws.</p>
              
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 w-full">
                {[
                  { title: 'Compare IPC & BNS', desc: 'Find equivalent sections in the new laws', icon: <Scale className="w-5 h-5 text-[#1d5ed8]" /> },
                  { title: 'Landmark Judgments', desc: 'Search precedents on fundamental rights', icon: <BookOpen className="w-5 h-5 text-[#1d5ed8]" /> }
                ].map((chip, i) => (
                  <button 
                    key={i}
                    onClick={() => { setInput(chip.title); }}
                    className="flex flex-col items-start p-5 bg-[#eaf2ff] hover:bg-[#dceaff] border border-[#d1e0f5] rounded-2xl transition-all text-left"
                  >
                    <div className="flex items-center gap-3 mb-2">
                      <div className="p-2 bg-[#f7faff] rounded-lg">{chip.icon}</div>
                      <span className="font-medium">{chip.title}</span>
                    </div>
                    <span className="text-sm text-[#142d57]/60">{chip.desc}</span>
                  </button>
                ))}
              </div>
            </div>
          ) : (
            <div className="space-y-6">
              {messages.map(msg => (
                <div key={msg.id} className={`flex ${msg.role === 'user' ? 'justify-end' : 'justify-start flex-col animate-in fade-in slide-in-from-bottom-2'}`}>
                  {msg.role === 'assistant' && (
                    <div className="flex items-center gap-3 mb-3">
                      <div className="w-8 h-8 rounded-full bg-gradient-to-br from-[#1d5ed8] to-[#dceaff] flex items-center justify-center">
                        <Sparkles className="w-4 h-4 text-white" />
                      </div>
                      <span className="text-sm font-medium text-[#142d57]/90">Research AI</span>
                    </div>
                  )}
                  <div className={`${msg.role === 'user' ? 'max-w-[85%] sm:max-w-[75%] px-5 py-3.5 bg-[#eaf2ff] text-[#142d57] rounded-3xl rounded-br-sm' : 'w-full pl-11 pr-4 text-[#142d57]/90'} text-[15px] leading-relaxed whitespace-pre-wrap`}>
                    {msg.content}
                  </div>
                </div>
              ))}
              
              {isLoading && (
                <div className="flex justify-start flex-col animate-in fade-in">
                  <div className="flex items-center gap-3 mb-3">
                     <div className="w-8 h-8 rounded-full bg-gradient-to-br from-[#1d5ed8] to-[#dceaff] flex items-center justify-center">
                       <Sparkles className="w-4 h-4 text-white animate-pulse" />
                     </div>
                     <span className="text-sm font-medium text-[#142d57]/90">Analyzing case laws...</span>
                  </div>
                  <div className="pl-11 py-2 flex gap-1.5">
                    <span className="w-2 h-2 rounded-full bg-[#1d5ed8]/40 animate-pulse" />
                    <span className="w-2 h-2 rounded-full bg-[#1d5ed8]/40 animate-pulse delay-150" />
                    <span className="w-2 h-2 rounded-full bg-[#1d5ed8]/40 animate-pulse delay-300" />
                  </div>
                </div>
              )}
              {error && (
                <div className="pl-11 flex items-center gap-2 text-red-400 text-sm">
                  <AlertCircle className="w-4 h-4" /> {error}
                </div>
              )}
              <div ref={messagesEndRef} className="h-4" />
            </div>
          )}
        </div>

        <div className="shrink-0 pb-8 pt-4 sticky bottom-0 bg-[#f7faff] z-20">
          <form onSubmit={handleSend} className="flex items-center gap-2 p-2 bg-[#eaf2ff] border border-[#d1e0f5] rounded-full focus-within:border-[#1d5ed8]/50 transition-all shadow-xl">
            <div className="w-10 h-10 flex items-center justify-center rounded-full text-[#142d57]/50 shrink-0">
              <Search className="w-5 h-5" />
            </div>
            <input
              type="text"
              value={input}
              onChange={e => setInput(e.target.value)}
              placeholder="Search case laws, BNSS sections, or legal precedents..."
              disabled={isLoading || !hasPremiumAccess}
              className="flex-1 bg-transparent border-none text-[#142d57] placeholder:text-[#142d57]/40 focus:ring-0 text-[15px] py-3 px-2 min-w-0"
              autoComplete="off"
            />
            <div className="pr-1">
              <button
                type="submit"
                disabled={isLoading || !input.trim() || !hasPremiumAccess}
                className="w-10 h-10 flex items-center justify-center rounded-full bg-[#1d5ed8] text-white hover:bg-[#174ea6] transition-colors disabled:opacity-50"
              >
                <Send className="w-4 h-4 ml-0.5" />
              </button>
            </div>
          </form>
        </div>
      </main>

      {/* Premium Lock Overlay */}
      {!isPremium && (
        <div style={{
          position: 'fixed',
          inset: 0,
          background: 'rgba(20, 45, 87, 0.35)',
          backdropFilter: 'blur(8px)',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'center',
          zIndex: 50,
          padding: '24px',
          textAlign: 'center',
        }}>
          <div style={{
            background: '#eaf2ff',
            border: '1px solid #1d5ed8',
            borderRadius: '20px',
            padding: '40px 28px',
            maxWidth: '360px',
            width: '100%',
          }}>
            <div style={{ fontSize: '2.5rem', marginBottom: '16px' }}>⚖️</div>
            <h2 style={{
              color: '#1d5ed8',
              fontSize: '1.4rem',
              fontWeight: 700,
              marginBottom: '12px'
            }}>
              Ask Draftee AI
            </h2>
            <p style={{
              color: '#142d57',
              opacity: 0.75,
              fontSize: '0.92rem',
              lineHeight: 1.6,
              marginBottom: '12px'
            }}>
              Your AI Legal Assistant for Indian Law.
            </p>
            <ul style={{
              textAlign: 'left',
              color: '#142d57',
              opacity: 0.8,
              fontSize: '0.88rem',
              marginBottom: '28px',
              lineHeight: 2,
              listStyle: 'none',
              padding: 0,
            }}>
              <li>⚖️ Legal Q&A</li>
              <li>🔎 Case Law Research</li>
              <li>📚 Bare Act Assistant</li>
              <li>✍️ Draft Improvement</li>
              <li>📄 Document Analysis</li>
            </ul>
            <a href="/pricing" style={{
              display: 'block',
              background: 'linear-gradient(135deg, #1d5ed8, #3b7be0)',
              color: '#f7faff',
              borderRadius: '12px',
              padding: '14px 32px',
              fontWeight: 700,
              fontSize: '0.95rem',
              textDecoration: 'none',
              marginBottom: '12px',
              cursor: 'pointer',
            }}>
              Upgrade to Premium →
            </a>
            <p style={{
              color: '#142d57',
              opacity: 0.45, 
              fontSize: '0.78rem'
            }}>
              Starting at ₹199/month
            </p>
          </div>
        </div>
      )}
    </div>
  );
}
