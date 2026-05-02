/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect, useCallback } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { 
  Send, Cpu, Shield, Activity, Zap, Mic, Palette, 
  LogIn, LogOut, Github, Terminal as TerminalIcon, Globe, Plus, Clock 
} from 'lucide-react';
import { GoogleGenAI, Type } from "@google/genai";
import { initializeApp } from 'firebase/app';
import { 
  getAuth, signInWithPopup, GoogleAuthProvider, onAuthStateChanged, signOut, User as FirebaseUser 
} from 'firebase/auth';
import { 
  getFirestore, doc, setDoc, getDoc, collection, addDoc, query, where, orderBy, limit, onSnapshot, serverTimestamp 
} from 'firebase/firestore';
import Cookies from 'js-cookie';
import firebaseConfig from '../firebase-applet-config.json';

// --- INITIALIZATION ---
const app = initializeApp(firebaseConfig);
const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);
const auth = getAuth(app);

// --- TYPES ---
interface GeminiResponse {
  intent: string;
  actions: string[];
  response: string;
  input?: string;
}

type Theme = 'gemini-blue';

interface ThemeConfig {
  primary: string;
  accent: string;
  bg: string;
  border: string;
  shadow: string;
}

const THEMES: Record<Theme, ThemeConfig> = {
  'gemini-blue': {
    primary: '#60a5fa',
    accent: '#3b82f6',
    bg: '#0a0a0f',
    border: '#1e1e24',
    shadow: 'shadow-[0_0_20px_rgba(59,130,246,0.3)]',
  }
};

// --- AI LOGIC ---
async function processCommand(command: string): Promise<GeminiResponse> {
  const genAI = new GoogleGenAI(process.env.GEMINI_API_KEY || "");
  const model = genAI.getGenerativeModel({ 
    model: "gemini-1.5-flash",
    systemInstruction: "You are Gemini, a helpful and sophisticated AI assistant. Respond to user prompts with a clear intent, a list of logical actions you would take, and a conversational response. Always output valid JSON."
  });

  try {
    const result = await model.generateContent({
      contents: [{ role: 'user', parts: [{ text: command }] }],
      generationConfig: {
        responseMimeType: "application/json",
      }
    });

    const text = result.response.text();
    return JSON.parse(text) as GeminiResponse;
  } catch (error) {
    console.error("Gemini communication error:", error);
    return {
      intent: "Diagnostics Required",
      actions: ["Check Link Stability", "Analyze Core Sync"],
      response: "I'm having a bit of trouble connecting to my neural network. Could you try again in a moment?"
    };
  }
}

// --- APP COMPONENT ---
export default function App() {
  const [user, setUser] = useState<FirebaseUser | null>(null);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState<GeminiResponse | null>(null);
  const [commandHistory, setCommandHistory] = useState<any[]>([]);
  const [theme, setTheme] = useState<Theme>('gemini-blue');
  const [isListening, setIsListening] = useState(false);
  const [githubConnected, setGithubConnected] = useState(false);
  const [cookieConsent, setCookieConsent] = useState(Cookies.get('gemini_auth_accepted') === 'true');
  const [showHistory, setShowHistory] = useState(false);

  const activeTheme = THEMES[theme];

  // Theme Persistence
  useEffect(() => {
    const savedTheme = Cookies.get('gemini_theme') as Theme;
    if (savedTheme && THEMES[savedTheme]) {
      setTheme(savedTheme);
    }
  }, []);

  const handleSetTheme = (newTheme: Theme) => {
    setTheme(newTheme);
    Cookies.set('gemini_theme', newTheme, { expires: 365 });
  };

  // Auth Listener
  useEffect(() => {
    let unsubscribeSnapshot: (() => void) | null = null;
    
    const unsubscribeAuth = onAuthStateChanged(auth, async (u) => {
      setUser(u);
      
      // Cleanup previous snapshot listener if it exists
      if (unsubscribeSnapshot) {
        unsubscribeSnapshot();
        unsubscribeSnapshot = null;
      }

      if (u) {
        try {
          const userDocRef = doc(db, 'users', u.uid);
          const userDoc = await getDoc(userDocRef);
          
          if (userDoc.exists()) {
            setGithubConnected(userDoc.data().githubConnected || false);
          } else {
            await setDoc(userDocRef, {
              uid: u.uid,
              email: u.email,
              displayName: u.displayName,
              photoURL: u.photoURL,
              createdAt: serverTimestamp(),
              githubConnected: false
            });
          }

          const q = query(
            collection(db, 'commands'),
            where('userId', '==', u.uid),
            orderBy('timestamp', 'desc'),
            limit(10)
          );
          
          unsubscribeSnapshot = onSnapshot(q, (snapshot) => {
            setCommandHistory(snapshot.docs.map(d => ({ id: d.id, ...d.data() })));
          }, (error) => {
            console.error("Firestore snapshot error:", error);
          });
        } catch (error) {
          console.error("Auth callback error:", error);
        }
      } else {
        setCommandHistory([]);
        setGithubConnected(false);
      }
    });

    return () => {
      unsubscribeAuth();
      if (unsubscribeSnapshot) unsubscribeSnapshot();
    };
  }, []);

  const handleLogin = async () => {
    const provider = new GoogleAuthProvider();
    try {
      await signInWithPopup(auth, provider);
    } catch (error) {
      console.error("Login failed:", error);
    }
  };

  const handleLogout = async () => {
    await signOut(auth);
    setResult(null);
    setCommandHistory([]);
  };

  const toggleGithub = async () => {
    if (!user) return;
    const newState = !githubConnected;
    setGithubConnected(newState);
    await setDoc(doc(db, 'users', user.uid), { githubConnected: newState }, { merge: true });
  };

  const startListening = useCallback(() => {
    const SpeechRecognition = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    if (!SpeechRecognition) return;
    const recognition = new SpeechRecognition();
    recognition.onstart = () => setIsListening(true);
    recognition.onresult = (e: any) => {
      const transcript = e.results[0][0].transcript;
      setInput(transcript);
    };
    recognition.onend = () => setIsListening(false);
    recognition.start();
  }, []);

  const handleSubmit = async (e?: any) => {
    e?.preventDefault();
    const cmd = input.trim();
    if (!cmd || loading || !user) return;

    setInput('');
    setLoading(true);

    const res = await processCommand(cmd);
    const finalResult = { ...res, input: cmd };
    setResult(finalResult);
    setLoading(false);

    try {
      await addDoc(collection(db, 'commands'), {
        userId: user.uid,
        input: cmd,
        intent: res.intent,
        actions: res.actions,
        response: res.response,
        timestamp: serverTimestamp()
      });
    } catch (err) {
      console.error("Firestore error:", err);
    }
  };

  return (
    <div className="min-h-screen bg-[#0a0a0f] text-white selection:bg-blue-500/30 font-sans relative overflow-hidden flex flex-col">
      {/* Dynamic Mesh Background */}
      <div className="fixed inset-0 pointer-events-none">
        <div className="absolute top-[-10%] left-[-10%] w-[50%] h-[50%] bg-blue-600/10 blur-[120px] rounded-full animate-pulse" />
        <div className="absolute bottom-[-10%] right-[-10%] w-[50%] h-[50%] bg-purple-600/10 blur-[120px] rounded-full animate-pulse delay-700" />
        <div className="absolute top-[20%] right-[10%] w-[30%] h-[30%] bg-indigo-600/5 blur-[100px] rounded-full" />
      </div>

      <header className="fixed top-0 left-0 right-0 h-20 bg-transparent z-40 flex items-center justify-between px-8">
        <div className="flex items-center gap-3">
           <div className="w-8 h-8 rounded-full bg-gradient-to-tr from-blue-500 via-purple-500 to-pink-500 animate-spin-slow" />
           <span className="text-xl font-medium tracking-tight">Gemini</span>
        </div>
        
        <div className="flex items-center gap-4">
           {user && (
              <button 
                onClick={() => setShowHistory(!showHistory)}
                className="xl:hidden p-2 rounded-full hover:bg-white/5 transition-colors"
              >
                 <Clock className="w-5 h-5 opacity-60" />
              </button>
           )}
           {user && (
              <button 
                onClick={() => { setResult(null); setInput(''); setShowHistory(false); }}
                className="flex items-center gap-2 px-4 py-2 bg-white/5 hover:bg-white/10 border border-white/10 rounded-full text-xs font-medium transition-all"
              >
                 <Plus className="w-4 h-4" />
                 <span className="hidden sm:inline">New Chat</span>
              </button>
           )}
           {user ? (
              <div className="flex items-center gap-4 bg-white/5 border border-white/10 px-4 py-2 rounded-full backdrop-blur-xl">
                 <img src={user.photoURL || ''} className="w-6 h-6 rounded-full" />
                 <span className="text-xs font-medium opacity-80">{user.displayName?.split(' ')[0]}</span>
                 <button onClick={handleLogout} className="opacity-40 hover:opacity-100 transition-opacity">
                    <LogOut className="w-4 h-4" />
                 </button>
              </div>
           ) : (
              <button 
                onClick={handleLogin}
                className="bg-white text-black px-6 py-2 rounded-full text-sm font-semibold hover:bg-white/90 transition-all shadow-lg"
              >
                Sign in
              </button>
           )}
        </div>
      </header>

      <main className="pt-24 pb-32 max-w-4xl mx-auto px-6 flex-1 flex flex-col w-full relative z-10">
        {!user ? (
          <div className="flex-1 flex flex-col items-center justify-center text-center space-y-8 min-h-[60vh]">
             <motion.div
               initial={{ opacity: 0, y: 20 }}
               animate={{ opacity: 1, y: 0 }}
               className="space-y-6"
             >
                <div className="w-24 h-24 rounded-full bg-gradient-to-tr from-blue-600/20 to-purple-600/20 mx-auto flex items-center justify-center">
                   <Shield className="w-10 h-10 text-white/50" />
                </div>
                <h1 className="text-5xl font-semibold tracking-tight text-transparent bg-clip-text bg-gradient-to-r from-blue-400 via-purple-400 to-pink-400">
                  Welcome to Gemini
                </h1>
                <p className="text-lg opacity-40 max-w-md mx-auto leading-relaxed">
                  Sign in with your Google account to access personalized assistance and history.
                </p>
                <button 
                   onClick={handleLogin}
                   className="bg-white text-black px-10 py-4 rounded-full text-lg font-bold shadow-2xl hover:scale-105 active:scale-95 transition-all"
                >
                   Login with Google
                </button>
             </motion.div>
          </div>
        ) : (
          <div className="flex-1 flex flex-col gap-12 overflow-hidden">
             {/* History/Responses Area */}
             <div className="flex-1 overflow-y-auto custom-scrollbar space-y-12 pr-4">
                <AnimatePresence mode="popLayout">
                   {loading || isListening ? (
                      <motion.div 
                        initial={{ opacity: 0 }} 
                        animate={{ opacity: 1 }} 
                        exit={{ opacity: 0 }}
                        className="flex items-center gap-4"
                      >
                         <div className="w-8 h-8 rounded-full border-2 border-white/10 border-t-blue-500 animate-spin" />
                         <span className="text-sm opacity-40 font-medium">
                            {isListening ? 'Listening...' : 'Thinking...'}
                         </span>
                      </motion.div>
                   ) : result ? (
                      <motion.div 
                        key={result.input || 'result'}
                        initial={{ opacity: 0, scale: 0.98 }}
                        animate={{ opacity: 1, scale: 1 }}
                        className="space-y-8"
                      >
                         {result.input && (
                            <div className="flex flex-col gap-2 mb-8">
                               <span className="text-[10px] font-bold uppercase tracking-widest text-white/20">Your prompt</span>
                               <p className="text-xl font-medium text-white/80">{result.input}</p>
                            </div>
                         )}
                         <div className="flex flex-col gap-4">
                            <span className="text-[10px] font-bold uppercase tracking-widest text-blue-400/60">Response</span>
                            <p className="text-2xl font-light leading-relaxed">
                               {result.response}
                            </p>
                         </div>

                         <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                            <div className="bg-white/5 border border-white/10 rounded-3xl p-6 backdrop-blur-xl">
                               <h3 className="text-xs font-bold opacity-30 uppercase tracking-widest mb-4">Intent</h3>
                               <p className="text-lg font-medium">{result.intent}</p>
                            </div>
                            <div className="bg-white/5 border border-white/10 rounded-3xl p-6 backdrop-blur-xl">
                               <h3 className="text-xs font-bold opacity-30 uppercase tracking-widest mb-4">Planned Actions</h3>
                               <div className="space-y-2">
                                  {result.actions.map((a, i) => (
                                     <div key={i} className="flex gap-3 text-sm opacity-60">
                                        <span className="text-blue-400">•</span>
                                        {a}
                                     </div>
                                  ))}
                                </div>
                            </div>
                         </div>
                      </motion.div>
                   ) : (
                      <motion.div 
                         initial={{ opacity: 0 }} 
                         animate={{ opacity: 1 }}
                         className="flex flex-col items-center justify-center h-full space-y-4 opacity-20"
                      >
                         <Globe className="w-16 h-16" />
                         <p className="text-xl font-light tracking-widest">Awaiting prompt</p>
                      </motion.div>
                   )}
                </AnimatePresence>
             </div>

             {/* Input Bar */}
             <div className="fixed bottom-10 left-6 right-6 max-w-4xl mx-auto">
                <form 
                  onSubmit={handleSubmit}
                  className="bg-[#1e1e24] border border-white/10 rounded-[40px] shadow-2xl p-2 pl-8 flex items-center gap-4 backdrop-blur-2xl"
                >
                   <input 
                     type="text"
                     value={input}
                     onChange={(e) => setInput(e.target.value)}
                     placeholder="Ask Gemini"
                     className="flex-1 bg-transparent border-none outline-none text-lg text-white placeholder:text-white/20"
                   />
                   <div className="flex items-center gap-2">
                      <button 
                        type="button"
                        onClick={startListening}
                        className={`p-4 rounded-full transition-all ${isListening ? 'bg-red-500 text-white' : 'hover:bg-white/5 opacity-40 hover:opacity-100'}`}
                      >
                         <Mic className="w-5 h-5" />
                      </button>
                      <button 
                        type="submit"
                        disabled={loading || !input.trim()}
                        className="bg-white text-black p-4 rounded-full hover:scale-105 active:scale-95 disabled:opacity-20 transition-all font-black"
                      >
                         <Send className="w-5 h-5" />
                      </button>
                   </div>
                </form>
                <div className="mt-4 flex justify-center gap-6">
                   <button onClick={toggleGithub} className={`text-[10px] font-bold tracking-widest uppercase transition-opacity ${githubConnected ? 'text-blue-400' : 'opacity-20 hover:opacity-100'}`}>
                      {githubConnected ? 'GitHub Sync Connected' : 'Sync GitHub'}
                   </button>
                   <a 
                     href="https://github.com/google-gemini/ai-studio-build" 
                     target="_blank" 
                     className="text-[10px] font-bold tracking-widest uppercase opacity-20 hover:opacity-100 transition-opacity"
                   >
                      View Source
                   </a>
                </div>
             </div>
          </div>
        )}
      </main>

      {/* History Sidebar (Minimalist floating style) */}
      <AnimatePresence>
         {user && commandHistory.length > 0 && (
            <motion.aside 
               initial={{ x: 300 }}
               animate={{ x: 0 }}
               className="fixed right-6 top-24 bottom-32 w-64 hidden xl:flex flex-col gap-4"
            >
               <h3 className="text-[10px] font-black tracking-[0.2em] opacity-30 uppercase ml-2">Recent activity</h3>
               <div className="flex-1 overflow-y-auto custom-scrollbar space-y-3">
                  {commandHistory.map((cmd) => (
                     <div 
                        key={cmd.id} 
                        onClick={() => setResult(cmd)}
                        className={`p-4 border rounded-2xl transition-all cursor-pointer ${result?.response === cmd.response ? 'bg-blue-500/10 border-blue-500/50' : 'bg-white/5 border-white/5 hover:bg-white/10'}`}
                     >
                        <p className="text-xs font-medium line-clamp-2 opacity-80">{cmd.input}</p>
                        <span className="text-[9px] opacity-20 mt-1 block uppercase">{cmd.timestamp?.toDate().toLocaleTimeString([], {hour: '2-digit', minute:'2-digit'})}</span>
                     </div>
                  ))}
               </div>
            </motion.aside>
         )}
      </AnimatePresence>

      {/* Privacy Protocol Banner */}
      <AnimatePresence>
        {!cookieConsent && (
          <motion.div 
            initial={{ y: 100 }}
            animate={{ y: 0 }}
            exit={{ y: 100 }}
            className="fixed bottom-0 left-0 right-0 z-50 bg-[#16161c] border-t border-white/10 backdrop-blur-2xl p-8"
          >
             <div className="max-w-6xl mx-auto flex flex-col md:flex-row items-center justify-between gap-8">
                <div className="flex items-center gap-6">
                   <Shield className="w-8 h-8 text-blue-400" />
                   <div className="space-y-1">
                      <p className="font-semibold text-lg">Your privacy matters</p>
                      <p className="text-sm opacity-40 max-w-xl">
                        I use persistent storage matrices to save your preferences and session state. By continuing, you agree to this data protocol.
                      </p>
                   </div>
                </div>
                <div className="flex gap-4">
                   <button 
                     onClick={() => {
                        Cookies.set('gemini_auth_accepted', 'true', { expires: 365 });
                        setCookieConsent(true);
                     }}
                     className="px-8 py-3 bg-white text-black font-bold rounded-full hover:bg-white/90 transition-all"
                   >
                      Agree
                   </button>
                </div>
             </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Mobile History Overlay */}
      <AnimatePresence>
         {showHistory && user && (
            <motion.div 
               initial={{ opacity: 0, y: 20 }}
               animate={{ opacity: 1, y: 0 }}
               exit={{ opacity: 0, y: 20 }}
               className="fixed inset-0 z-[60] bg-[#0a0a0f] p-8 xl:hidden flex flex-col gap-8"
            >
               <div className="flex items-center justify-between">
                  <h2 className="text-xl font-semibold">Recent activity</h2>
                  <button onClick={() => setShowHistory(false)} className="p-2 opacity-60">
                     <Plus className="w-6 h-6 rotate-45" />
                  </button>
               </div>
               <div className="flex-1 overflow-y-auto custom-scrollbar space-y-4">
                  {commandHistory.map((cmd) => (
                     <div 
                        key={cmd.id} 
                        onClick={() => { setResult(cmd); setShowHistory(false); }}
                        className="p-6 bg-white/5 border border-white/5 rounded-3xl"
                     >
                        <p className="text-sm font-medium line-clamp-3 opacity-90 mb-2">{cmd.input}</p>
                        <span className="text-[10px] opacity-30 uppercase tracking-widest">{cmd.timestamp?.toDate().toLocaleString()}</span>
                     </div>
                  ))}
               </div>
            </motion.div>
         )}
      </AnimatePresence>
    </div>
  );
}

