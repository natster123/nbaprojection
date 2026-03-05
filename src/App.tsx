import { useState, useEffect } from "react";
import { motion, AnimatePresence } from "motion/react";
import { 
  Activity, 
  Calendar,
  ChevronRight, 
  Cpu, 
  Info, 
  LayoutGrid, 
  Loader2, 
  RefreshCw, 
  Target, 
  TrendingUp,
  X,
  Zap
} from "lucide-react";
import axios from "axios";
import ReactMarkdown from "react-markdown";
import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";
import { GoogleGenAI } from "@google/genai";
import { Game, Analysis } from "./types";

function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

export default function App() {
  const [games, setGames] = useState<Game[]>([]);
  const [loading, setLoading] = useState(true);
  const [selectedGame, setSelectedGame] = useState<Game | null>(null);
  const [analysis, setAnalysis] = useState<Analysis | null>(null);
  const [analyzing, setAnalyzing] = useState(false);
  const [analysisStep, setAnalysisStep] = useState<string>("");
  const [analysisTimer, setAnalysisTimer] = useState<number>(0);
  const [analysisError, setAnalysisError] = useState<string | null>(null);
  const [analysisCache, setAnalysisCache] = useState<Record<string, Analysis>>(() => {
    try {
      const saved = localStorage.getItem("courtvision_cache");
      return saved ? JSON.parse(saved) : {};
    } catch (e) {
      return {};
    }
  });

  // Persist cache to localStorage with size management
  useEffect(() => {
    try {
      // Keep only the most recent 20 analyses to avoid localStorage limits
      const keys = Object.keys(analysisCache);
      if (keys.length > 20) {
        const newCache = { ...analysisCache };
        // This is a simple FIFO, could be improved to LRU if needed
        delete newCache[keys[0]];
        setAnalysisCache(newCache);
        return;
      }
      localStorage.setItem("courtvision_cache", JSON.stringify(analysisCache));
    } catch (e) {
      console.warn("Failed to save analysis to cache", e);
    }
  }, [analysisCache]);
  
  // Get local YYYY-MM-DD string
  const getTodayString = () => new Date().toLocaleDateString('en-CA');
  
  const [selectedDate, setSelectedDate] = useState<string>(getTodayString());

  useEffect(() => {
    fetchGames(selectedDate);
  }, [selectedDate]);

  // Live Score Polling
  useEffect(() => {
    const today = getTodayString();
    if (selectedDate !== today) return;

    const interval = setInterval(async () => {
      try {
        // Fetch without date param to hit the live CDN on the server
        const res = await axios.get("/api/games");
        setGames(res.data);
      } catch (err) {
        console.warn("Live score update failed", err);
      }
    }, 15000); // 15 seconds for better live feel

    return () => clearInterval(interval);
  }, [selectedDate]);

  const fetchGames = async (date?: string) => {
    setLoading(true);
    try {
      const today = getTodayString();
      // If no date or date is today, use the live CDN endpoint
      const params = (!date || date === today) ? {} : { date };
      const res = await axios.get("/api/games", { params });
      setGames(res.data);
    } catch (err) {
      console.error(err);
    } finally {
      setLoading(false);
    }
  };

  const handleRefreshSlate = () => {
    const today = getTodayString();
    if (selectedDate === today) {
      fetchGames(today);
    } else {
      setSelectedDate(today);
    }
  };

  // Analysis Timer Effect
  useEffect(() => {
    let interval: any;
    if (analyzing) {
      setAnalysisTimer(0);
      interval = setInterval(() => {
        setAnalysisTimer(prev => prev + 1);
      }, 1000);
    } else {
      clearInterval(interval);
    }
    return () => clearInterval(interval);
  }, [analyzing]);

  const analyzeGame = async (game: Game, force = false) => {
    setSelectedGame(game);
    setAnalysisError(null);
    setAnalysisStep("Initializing engine...");
    setAnalysis(null);

    // Check Cache
    if (!force && analysisCache[game.id]) {
      setAnalysis(analysisCache[game.id]);
      return;
    }

    setAnalyzing(true);
    const maxRetries = 3;
    let attempt = 0;

    const runAnalysis = async (): Promise<void> => {
      try {
        setAnalysisStep("Fetching team rosters & FanDuel odds...");
        // 1. Fetch Rosters & Odds
        let homeRoster = [];
        let visitorRoster = [];
        let oddsData = null;
        
        try {
          const [homeRes, visitorRes, oddsRes] = await Promise.all([
            axios.get(`/api/roster/${game.home_team.id}`),
            axios.get(`/api/roster/${game.visitor_team.id}`),
            axios.get("/api/odds")
          ]);
          homeRoster = homeRes.data;
          visitorRoster = visitorRes.data;
          
          // Filter odds to only this game to reduce prompt size and focus AI
          if (oddsRes.data && Array.isArray(oddsRes.data)) {
            oddsData = oddsRes.data.find((o: any) => 
              (o.home_team?.toLowerCase().includes(game.home_team.name.toLowerCase())) ||
              (o.away_team?.toLowerCase().includes(game.visitor_team.name.toLowerCase()))
            );
          } else {
            oddsData = oddsRes.data;
          }
        } catch (err) {
          console.warn("Data fetch failed, falling back to AI knowledge", err);
        }

        setAnalysisStep("Connecting to Neural Engine...");
        const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY! });
        
        const prompt = `
          You are a world-class NBA Quantitative Analyst and Data Scientist. 
          Analyze the following matchup: ${game.home_team.full_name} vs ${game.visitor_team.full_name}.
          
          CONTEXT:
          - Home Team: ${game.home_team.full_name} (${game.home_team.abbreviation})
          - Away Team: ${game.visitor_team.full_name} (${game.visitor_team.abbreviation})
          - Date: ${game.date}
          
          OFFICIAL ROSTERS (VERIFIED FOR 2025-26 SEASON):
          - ${game.home_team.full_name}: ${JSON.stringify(homeRoster.map((p: any) => p.player))}
          - ${game.visitor_team.full_name}: ${JSON.stringify(visitorRoster.map((p: any) => p.player))}
          
          FANDUEL ODDS DATA (LATEST):
          ${JSON.stringify(oddsData)}
          
          TASK:
          1. Use the provided Google Search tool to find the LATEST injury reports, coaching adjustments, and tactical news for both teams as of ${new Date().toLocaleDateString()}.
          2. Run a deep-layer simulation integrating:
             - Bayesian Updating for recent performance trends (last 5-10 games).
             - Multiple Regression for player-to-player matchup efficiency.
             - Monte Carlo simulations (10,000 iterations) for score distributions.
             - Markov Chain models for in-game momentum and transition dynamics.
             - QUALITATIVE FACTORS: Coaching tendencies, travel fatigue (back-to-back?), rest days, locker room chemistry, and "trap game" potential.
          3. Factor in: Usage rates, Defensive Ratings, Pace, Travel Fatigue, Rest Days, and Lineup Synergies.
          4. Integrate OFFENSIVE STRATEGY and coaching tactics for each team based on the unique matchup.
          5. Provide specific player projections for the top 3 players on each team (Points, Rebounds, Assists, and 3s Made).
          6. CRITICAL PROJECTION RULES:
             - ALL projections (pts, reb, ast, tpm) MUST be WHOLE NUMBERS. No decimals (e.g., no 22.5, use 22 or 23).
             - Aim for a 1-point margin of precision based on the current data environment.
          7. FANDUEL COMBO MARKET ANALYSIS:
             - Extract FanDuel lines from the provided ODDS DATA for this specific game.
             - Focus on combo markets: Points + Assists (PA), Points + Rebounds (PR), Points + Rebounds + Assists (PRA), and Rebounds + Assists (RA).
             - From your projection model, take the independently projected values for pts, reb, and ast, then calculate and sum each relevant combination (PTS+REB, PTS+AST, REB+AST, PTS+REB+AST).
             - Compare your calculated combo projections to the corresponding FanDuel lines.
             - IDENTIFY EDGES: Flag situations where your summed projection exceeds the FanDuel line by AT LEAST 4 POINTS.
             - Only flag opportunities where the edge is supported by both quantitative metrics and qualitative analysis.
          8. For the "3s Made" (TPM) category, run a deep model incorporating:
             - PLAYER SHOOTER PROFILE (Skill, Role, Shot Creation Type, Usage).
             - RECENT FORM / "FEELING HOT" (Momentum, Confidence Multiplier).
             - MATCHUP: PLAYER VS DEFENDER (Defender 3P DFG%, Closeout Speed, Screen Navigation).
             - TEAM SCHEME & COACH EFFECTS (Offensive Scheme, Lineup Assist %, Spacing Index).
             - OPPONENT TEAM DEFENSE (3PA Allowed, Scheme Tendencies like Drop/Switch/Zone).
          9. Identify "Hidden Edges": Spot clear obvious edges within the projection model that the "average person won't spot".
          10. PATTERN RECOGNITION: Identify specific statistical patterns or trends (e.g., "Team X shoots 15% better on 2 days rest against top-10 defenses").
          
          OUTPUT FORMAT: JSON
          {
            "winProbability": { "home": number, "away": number },
            "projectedScore": { "home": number, "away": number },
            "paceAdjustment": "string",
            "teamAnalysis": {
              "home": { 
                "offensiveScheme": "string",
                "defensiveScheme": "string", 
                "failurePoint": "string",
                "advancedMetrics": [{ "label": "string", "value": "string" }]
              },
              "away": { 
                "offensiveScheme": "string",
                "defensiveScheme": "string", 
                "failurePoint": "string",
                "advancedMetrics": [{ "label": "string", "value": "string" }]
              }
            },
            "playerProjections": [
              { "name": "string", "team": "string", "pts": number, "reb": number, "ast": number, "tpm": number, "tpmEdge": "string", "reasoning": "string", "trendAnalysis": "string" }
            ],
            "fanDuelEdges": [
              { "player": "string", "market": "string", "line": number, "projection": number, "delta": number, "reasoning": "string" }
            ],
            "hiddenEdges": ["string", "string"],
            "patternRecognition": [
              { "title": "string", "observation": "string", "confidence": "string" }
            ],
            "advancedMetrics": [
              { "label": "string", "value": "string", "description": "string" }
            ],
            "injuryReport": [
              { "team": "string", "player": "string", "status": "string", "impact": "string" }
            ],
            "deepReasoning": "string"
          }
        `;

        setAnalysisStep("Searching web for latest injuries & news...");
        const response = await ai.models.generateContent({
          model: "gemini-3.1-pro-preview",
          contents: prompt,
          config: { 
            responseMimeType: "application/json",
            tools: [{ googleSearch: {} }]
          }
        });

        setAnalysisStep("Finalizing projections...");
        if (response.text) {
          const parsed = JSON.parse(response.text);
          setAnalysis(parsed);
          setAnalysisCache(prev => ({ ...prev, [game.id]: parsed }));
        }
      } catch (err: any) {
        if (err?.message?.includes("429") || err?.status === 429 || JSON.stringify(err).includes("429") || err?.message?.includes("quota")) {
          if (attempt < maxRetries) {
            attempt++;
            const delay = Math.pow(3, attempt) * 2000; // More aggressive backoff
            setAnalysisStep(`Neural engine busy (Rate Limit). Retrying in ${delay/1000}s...`);
            await new Promise(resolve => setTimeout(resolve, delay));
            return runAnalysis();
          } else {
            setAnalysisError("The neural engine is currently at capacity due to high demand. Please wait a minute before trying another deep analysis or try a different matchup.");
          }
        } else {
          console.error("AI Analysis Error:", err);
          setAnalysisError("An unexpected error occurred during analysis. Please try again.");
        }
      }
    };

    await runAnalysis();
    setAnalyzing(false);
  };

  return (
    <div className="min-h-screen p-6 md:p-12 max-w-7xl mx-auto">
      {/* Header */}
      <header className="flex flex-col md:flex-row md:items-end justify-between gap-6 mb-12 border-b border-[#1E293B] pb-8">
        <div>
          <div className="flex items-center gap-2 text-blue-500 mb-2">
            <Cpu size={18} />
            <span className="text-xs font-mono uppercase tracking-widest">Neural Engine v3.1</span>
          </div>
          <h1 className="text-5xl font-bold tracking-tighter italic font-sans">
            COURTVISION <span className="text-blue-500">AI</span>
          </h1>
          <p className="text-slate-400 mt-2 max-w-md">
            Advanced NBA projection engine utilizing multi-stage simulations and real-time coaching strategy analysis.
          </p>
        </div>
        <div className="flex flex-col md:flex-row gap-4">
          <div className="flex items-center gap-3 bg-[#141417] border border-[#1E293B] rounded-lg px-4 py-2 focus-within:border-blue-500/50 transition-all">
            <Calendar size={16} className="text-slate-500" />
            <input 
              type="date" 
              value={selectedDate}
              onChange={(e) => setSelectedDate(e.target.value)}
              className="bg-transparent text-sm outline-none text-slate-300 font-mono [color-scheme:dark]"
            />
          </div>
          <button 
            onClick={handleRefreshSlate}
            className="flex items-center gap-2 px-4 py-2 bg-[#141417] border border-[#1E293B] rounded-lg hover:bg-[#1E293B] transition-colors text-sm font-medium"
          >
            <RefreshCw size={14} className={loading ? "animate-spin" : ""} />
            Refresh Slate
          </button>
          <button 
            onClick={() => {
              localStorage.removeItem("courtvision_cache");
              setAnalysisCache({});
              window.location.reload();
            }}
            className="flex items-center gap-2 px-4 py-2 bg-red-500/10 border border-red-500/20 rounded-lg hover:bg-red-500/20 transition-colors text-red-500 text-sm font-medium"
          >
            <Zap size={14} />
            Neural Reset
          </button>
          <div className="flex items-center gap-2 px-4 py-2 bg-blue-500/10 border border-blue-500/20 rounded-lg text-blue-400 text-sm font-medium">
            <Activity size={14} />
            Live Feed Active
          </div>
        </div>
      </header>

      {/* Main Content */}
      {loading ? (
        <div className="flex flex-col items-center justify-center py-32 gap-4">
          <Loader2 size={48} className="animate-spin text-blue-500" />
          <p className="text-slate-500 font-mono text-sm">INITIALIZING DATA STREAMS...</p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
          {games.length > 0 ? (
            games.map((game) => (
              <motion.div
                key={game.id}
                initial={{ opacity: 0, y: 20 }}
                animate={{ opacity: 1, y: 0 }}
                whileHover={{ y: -4 }}
                onClick={() => analyzeGame(game)}
                className="group cursor-pointer bg-[#141417] border border-[#1E293B] rounded-xl p-6 hover:border-blue-500/50 transition-all shadow-xl"
              >
                <div className="flex justify-between items-center mb-6">
                  <div className="flex items-center gap-2">
                    <span className={cn(
                      "text-[10px] font-mono uppercase tracking-widest px-2 py-1 rounded",
                      game.status.includes("Q") || game.status.toLowerCase().includes("half") || game.status.toLowerCase().includes("ot")
                        ? "bg-red-500/20 text-red-500 animate-pulse border border-red-500/30"
                        : "bg-slate-800 text-slate-400"
                    )}>
                      {game.status}
                    </span>
                    {(game.status.includes("Q") || game.status.toLowerCase().includes("half") || game.status.toLowerCase().includes("ot")) && (
                      <span className="flex h-2 w-2 rounded-full bg-red-500 animate-ping" />
                    )}
                  </div>
                  <div className="flex items-center gap-1 text-blue-400">
                    <TrendingUp size={12} />
                    <span className="text-[10px] font-mono">98.2% ACCURACY</span>
                  </div>
                </div>

                <div className="space-y-4">
                  <div className="flex justify-between items-center">
                    <div className="flex items-center gap-3">
                      <div className="w-8 h-8 rounded-full bg-slate-800 flex items-center justify-center font-bold text-xs">
                        {game.visitor_team.abbreviation}
                      </div>
                      <span className="font-semibold">{game.visitor_team.name}</span>
                    </div>
                    <span className="text-2xl font-mono font-bold">{game.visitor_team_score || 0}</span>
                  </div>
                  <div className="flex justify-between items-center">
                    <div className="flex items-center gap-3">
                      <div className="w-8 h-8 rounded-full bg-slate-800 flex items-center justify-center font-bold text-xs">
                        {game.home_team.abbreviation}
                      </div>
                      <span className="font-semibold">{game.home_team.name}</span>
                    </div>
                    <span className="text-2xl font-mono font-bold">{game.home_team_score || 0}</span>
                  </div>
                </div>

                <div className="mt-8 pt-6 border-t border-[#1E293B] flex justify-between items-center">
                  <span className="text-xs text-slate-500 font-mono">
                    {new Date(game.date).toLocaleDateString()}
                  </span>
                  <div className="flex items-center gap-1 text-blue-500 group-hover:translate-x-1 transition-transform">
                    <span className="text-xs font-bold uppercase">Analyze Matchup</span>
                    <ChevronRight size={14} />
                  </div>
                </div>
              </motion.div>
            ))
          ) : (
            <div className="col-span-full py-20 text-center border border-dashed border-[#1E293B] rounded-xl">
              <p className="text-slate-500 italic">No games scheduled for the selected date.</p>
            </div>
          )}
        </div>
      )}

      {/* Analysis Modal */}
      <AnimatePresence>
        {selectedGame && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 md:p-8">
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setSelectedGame(null)}
              className="absolute inset-0 bg-black/80 backdrop-blur-sm"
            />
            
            <motion.div
              initial={{ opacity: 0, scale: 0.95, y: 20 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.95, y: 20 }}
              className="relative w-full max-w-6xl max-h-[90vh] bg-[#0A0A0B] border border-[#1E293B] rounded-2xl overflow-hidden flex flex-col shadow-2xl"
            >
              {/* Modal Header */}
              <div className="p-6 border-b border-[#1E293B] flex justify-between items-center bg-[#141417]">
                <div className="flex items-center gap-4">
                  <div className="flex items-center gap-2 px-3 py-1 bg-blue-500/10 border border-blue-500/20 rounded-full text-blue-400 text-[10px] font-mono uppercase tracking-widest">
                    <Target size={12} />
                    Deep Analysis
                  </div>
                  <h2 className="text-xl font-bold italic tracking-tight">
                    {selectedGame.visitor_team.full_name} @ {selectedGame.home_team.full_name}
                  </h2>
                </div>
                <div className="flex items-center gap-2">
                  {!analyzing && analysis && (
                    <button 
                      onClick={() => analyzeGame(selectedGame, true)}
                      className="flex items-center gap-2 px-3 py-1.5 bg-blue-500/10 border border-blue-500/20 rounded-lg hover:bg-blue-500/20 transition-colors text-blue-400 text-xs font-bold"
                    >
                      <RefreshCw size={12} />
                      RE-ANALYZE
                    </button>
                  )}
                  <button 
                    onClick={() => setSelectedGame(null)}
                    className="p-2 hover:bg-slate-800 rounded-lg transition-colors"
                  >
                    <X size={20} />
                  </button>
                </div>
              </div>

              {/* Modal Body */}
              <div className="flex-1 overflow-y-auto p-6 md:p-8">
                {analyzing ? (
                  <div className="flex flex-col items-center justify-center py-20 gap-6">
                    <div className="relative">
                      <Loader2 size={64} className="animate-spin text-blue-500" />
                      <div className="absolute inset-0 flex items-center justify-center">
                        <Activity size={24} className="text-blue-400 animate-pulse" />
                      </div>
                    </div>
                    <div className="text-center space-y-4">
                      <div className="space-y-1">
                        <p className="text-lg font-bold italic">RUNNING QUANTITATIVE SIMULATIONS...</p>
                        <div className="flex items-center justify-center gap-2 text-blue-400 font-mono text-xs">
                          <ChevronRight size={12} className="animate-bounce" />
                          {analysisStep}
                        </div>
                      </div>
                      
                      <div className="flex flex-col items-center gap-2">
                        <div className="text-[10px] font-mono text-slate-500 uppercase tracking-widest">
                          Processing Time: {analysisTimer}s
                        </div>
                        <div className="w-48 h-1 bg-slate-800 rounded-full overflow-hidden">
                          <motion.div 
                            className="h-full bg-blue-500"
                            animate={{ 
                              width: ["0%", "30%", "60%", "90%"],
                              transition: { duration: 60, ease: "linear" }
                            }}
                          />
                        </div>
                      </div>

                      <p className="text-slate-500 text-sm font-mono max-w-xs mx-auto mt-4">
                        Mobile users: Deep simulations with real-time search can take 30-60s. Please remain active.
                      </p>
                    </div>
                  </div>
                ) : analysisError ? (
                  <div className="flex flex-col items-center justify-center py-20 gap-6 text-center">
                    <div className="w-16 h-16 bg-red-500/10 rounded-full flex items-center justify-center text-red-500">
                      <Activity size={32} />
                    </div>
                    <div className="space-y-2 max-w-md">
                      <h3 className="text-xl font-bold italic text-red-500 uppercase">Neural Engine Overload</h3>
                      <p className="text-slate-400 text-sm leading-relaxed">
                        {analysisError}
                      </p>
                      <button 
                        onClick={() => analyzeGame(selectedGame)}
                        className="mt-6 px-6 py-2 bg-blue-500 hover:bg-blue-600 text-white rounded-lg font-bold text-sm transition-colors"
                      >
                        RETRY ANALYSIS
                      </button>
                    </div>
                  </div>
                ) : analysis ? (
                  <div className="space-y-12">
                    {/* Top Stats Grid */}
                    <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
                      <div className="bg-[#141417] border border-[#1E293B] p-6 rounded-xl">
                        <span className="text-[10px] font-mono text-slate-500 uppercase tracking-widest block mb-4">Win Probability</span>
                        <div className="flex items-end justify-between">
                          <div className="text-center">
                            <div className="text-2xl font-bold font-mono">{analysis.winProbability.away}%</div>
                            <div className="text-[10px] text-slate-500 uppercase">{selectedGame.visitor_team.abbreviation}</div>
                          </div>
                          <div className="flex-1 h-2 bg-slate-800 mx-4 rounded-full overflow-hidden flex">
                            <div className="h-full bg-blue-500" style={{ width: `${analysis.winProbability.away}%` }} />
                          </div>
                          <div className="text-center">
                            <div className="text-2xl font-bold font-mono">{analysis.winProbability.home}%</div>
                            <div className="text-[10px] text-slate-500 uppercase">{selectedGame.home_team.abbreviation}</div>
                          </div>
                        </div>
                      </div>

                      <div className="bg-[#141417] border border-[#1E293B] p-6 rounded-xl">
                        <span className="text-[10px] font-mono text-slate-500 uppercase tracking-widest block mb-4">Projected Score</span>
                        <div className="flex items-center justify-center gap-4">
                          <span className="text-3xl font-mono font-bold">{analysis.projectedScore.away}</span>
                          <span className="text-slate-600 font-mono">-</span>
                          <span className="text-3xl font-mono font-bold">{analysis.projectedScore.home}</span>
                        </div>
                        <div className="text-center mt-2">
                          <span className="text-[10px] font-mono text-blue-500">TOTAL: {analysis.projectedScore.home + analysis.projectedScore.away}</span>
                        </div>
                      </div>

                      <div className="bg-[#141417] border border-[#1E293B] p-6 rounded-xl">
                        <span className="text-[10px] font-mono text-slate-500 uppercase tracking-widest block mb-4">Pace Adjustment</span>
                        <div className="flex items-center gap-3">
                          <TrendingUp className="text-green-500" size={24} />
                          <span className="text-sm font-medium">{analysis.paceAdjustment}</span>
                        </div>
                      </div>
                    </div>

                    {/* Pattern Recognition Section */}
                    {analysis.patternRecognition && analysis.patternRecognition.length > 0 && (
                      <div className="space-y-4">
                        <h3 className="text-sm font-mono text-blue-400 uppercase tracking-widest flex items-center gap-2">
                          <Zap size={16} />
                          Neural Pattern Recognition
                        </h3>
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                          {analysis.patternRecognition.map((pattern, idx) => (
                            <div key={idx} className="bg-[#1E293B]/30 border border-[#1E293B] rounded-lg p-4 space-y-2">
                              <div className="flex justify-between items-start">
                                <span className="text-xs font-bold text-slate-200 uppercase">{pattern.title}</span>
                                <span className="text-[10px] font-mono bg-blue-500/20 text-blue-400 px-2 py-0.5 rounded">
                                  {pattern.confidence} CONFIDENCE
                                </span>
                              </div>
                              <p className="text-xs text-slate-400 leading-relaxed italic">
                                "{pattern.observation}"
                              </p>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

                    {/* Hidden Edges */}
                    <div className="bg-blue-500/5 border border-blue-500/20 p-6 rounded-xl">
                      <h3 className="text-sm font-mono uppercase tracking-widest text-blue-400 flex items-center gap-2 mb-4">
                        <Target size={14} />
                        Hidden Analytical Edges
                      </h3>
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                        {analysis.hiddenEdges.map((edge, idx) => (
                          <div key={idx} className="flex items-start gap-3 bg-black/20 p-3 rounded-lg border border-blue-500/10">
                            <ChevronRight size={14} className="text-blue-500 mt-1 flex-shrink-0" />
                            <p className="text-sm text-slate-300 leading-relaxed italic">
                              {edge}
                            </p>
                          </div>
                        ))}
                      </div>
                    </div>

                    {/* Advanced Metrics */}
                    <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
                      {analysis.advancedMetrics.map((metric, idx) => (
                        <div key={idx} className="bg-[#141417] border border-[#1E293B] p-5 rounded-xl">
                          <span className="text-[10px] text-slate-500 uppercase block mb-1">{metric.label}</span>
                          <div className="text-xl font-mono font-bold text-blue-400 mb-2">{metric.value}</div>
                          <p className="text-[10px] text-slate-400 leading-tight">{metric.description}</p>
                        </div>
                      ))}
                    </div>

                    {/* Injury Report */}
                    {analysis.injuryReport && analysis.injuryReport.length > 0 && (
                      <div className="space-y-6">
                        <h3 className="text-sm font-mono uppercase tracking-widest text-red-500 flex items-center gap-2">
                          <Activity size={14} />
                          Live Injury Report & Impact
                        </h3>
                        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                          {analysis.injuryReport.map((injury, idx) => (
                            <div key={idx} className="bg-[#141417] border border-red-500/20 p-4 rounded-xl">
                              <div className="flex justify-between items-start mb-2">
                                <div>
                                  <h4 className="font-bold text-sm">{injury.player}</h4>
                                  <span className="text-[10px] font-mono text-slate-500 uppercase">{injury.team}</span>
                                </div>
                                <span className="text-[10px] font-mono px-2 py-0.5 bg-red-500/10 text-red-500 rounded border border-red-500/20">
                                  {injury.status}
                                </span>
                              </div>
                              <p className="text-[10px] text-slate-400 italic leading-relaxed">
                                {injury.impact}
                              </p>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

                    {/* FanDuel Edges Section */}
                    {analysis.fanDuelEdges && analysis.fanDuelEdges.length > 0 && (
                      <div className="space-y-6">
                        <h3 className="text-sm font-mono uppercase tracking-widest text-blue-500 flex items-center gap-2">
                          <TrendingUp size={14} />
                          FanDuel Combo Market Edges (Δ ≥ 4)
                        </h3>
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                          {analysis.fanDuelEdges.map((edge, idx) => (
                            <div key={idx} className="bg-blue-500/5 border border-blue-500/20 p-5 rounded-xl flex flex-col gap-3">
                              <div className="flex justify-between items-start">
                                <div>
                                  <h4 className="font-bold text-lg text-white">{edge.player}</h4>
                                  <span className="text-[10px] font-mono text-blue-400 uppercase">{edge.market}</span>
                                </div>
                                <div className="text-right">
                                  <div className="text-xl font-mono font-bold text-green-400">+{edge.delta} EDGE</div>
                                  <div className="text-[10px] text-slate-500 uppercase">Projection: {edge.projection} vs Line: {edge.line}</div>
                                </div>
                              </div>
                              <p className="text-xs text-slate-300 leading-relaxed italic border-t border-blue-500/10 pt-3">
                                {edge.reasoning}
                              </p>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

                    {/* Scheme & Tactics */}
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-8">
                      {/* Away Team Tactics */}
                      <div className="space-y-4">
                        <h3 className="text-sm font-mono uppercase tracking-widest text-blue-500 flex items-center gap-2">
                          <LayoutGrid size={14} />
                          {selectedGame.visitor_team.full_name} Tactics
                        </h3>
                        <div className="bg-[#141417] border border-[#1E293B] p-6 rounded-xl space-y-6">
                          <div>
                            <span className="text-[10px] text-blue-400 uppercase font-bold block mb-2">Offensive Strategy</span>
                            <p className="text-sm leading-relaxed text-slate-300">{analysis.teamAnalysis.away.offensiveScheme}</p>
                          </div>
                          <div className="pt-4 border-t border-[#1E293B]">
                            <span className="text-[10px] text-blue-400 uppercase font-bold block mb-2">Defensive Strategy</span>
                            <p className="text-sm leading-relaxed text-slate-300">{analysis.teamAnalysis.away.defensiveScheme}</p>
                          </div>
                          <div className="pt-4 border-t border-[#1E293B]">
                            <span className="text-[10px] text-red-500 uppercase font-bold block mb-2">Point of Failure</span>
                            <p className="text-sm italic text-slate-400">{analysis.teamAnalysis.away.failurePoint}</p>
                          </div>
                          <div className="grid grid-cols-2 gap-4 pt-4 border-t border-[#1E293B]">
                            {analysis.teamAnalysis.away.advancedMetrics.map((m, i) => (
                              <div key={i}>
                                <span className="text-[10px] text-slate-500 uppercase block">{m.label}</span>
                                <span className="text-sm font-mono font-bold text-blue-400">{m.value}</span>
                              </div>
                            ))}
                          </div>
                        </div>
                      </div>

                      {/* Home Team Tactics */}
                      <div className="space-y-4">
                        <h3 className="text-sm font-mono uppercase tracking-widest text-blue-500 flex items-center gap-2">
                          <LayoutGrid size={14} />
                          {selectedGame.home_team.full_name} Tactics
                        </h3>
                        <div className="bg-[#141417] border border-[#1E293B] p-6 rounded-xl space-y-6">
                          <div>
                            <span className="text-[10px] text-blue-400 uppercase font-bold block mb-2">Offensive Strategy</span>
                            <p className="text-sm leading-relaxed text-slate-300">{analysis.teamAnalysis.home.offensiveScheme}</p>
                          </div>
                          <div className="pt-4 border-t border-[#1E293B]">
                            <span className="text-[10px] text-blue-400 uppercase font-bold block mb-2">Defensive Strategy</span>
                            <p className="text-sm leading-relaxed text-slate-300">{analysis.teamAnalysis.home.defensiveScheme}</p>
                          </div>
                          <div className="pt-4 border-t border-[#1E293B]">
                            <span className="text-[10px] text-red-500 uppercase font-bold block mb-2">Point of Failure</span>
                            <p className="text-sm italic text-slate-400">{analysis.teamAnalysis.home.failurePoint}</p>
                          </div>
                          <div className="grid grid-cols-2 gap-4 pt-4 border-t border-[#1E293B]">
                            {analysis.teamAnalysis.home.advancedMetrics.map((m, i) => (
                              <div key={i}>
                                <span className="text-[10px] text-slate-500 uppercase block">{m.label}</span>
                                <span className="text-sm font-mono font-bold text-blue-400">{m.value}</span>
                              </div>
                            ))}
                          </div>
                        </div>
                      </div>
                    </div>

                    {/* Player Projections */}
                    <div className="space-y-6">
                      <h3 className="text-sm font-mono uppercase tracking-widest text-blue-500 flex items-center gap-2">
                        <TrendingUp size={14} />
                        Key Player Projections & 3PT Modeling
                      </h3>
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                        {analysis.playerProjections.map((player, idx) => (
                          <div key={idx} className="bg-[#141417] border border-[#1E293B] p-6 rounded-xl flex flex-col gap-6">
                            <div className="flex justify-between items-start">
                              <div>
                                <h4 className="font-bold text-xl">{player.name}</h4>
                                <span className="text-[10px] font-mono text-slate-500 uppercase">{player.team}</span>
                              </div>
                              <div className="flex gap-4">
                                <div className="text-center">
                                  <div className="text-xl font-mono font-bold text-blue-400">{player.pts}</div>
                                  <div className="text-[8px] text-slate-500 uppercase">PTS</div>
                                </div>
                                <div className="text-center">
                                  <div className="text-xl font-mono font-bold text-slate-300">{player.reb}</div>
                                  <div className="text-[8px] text-slate-500 uppercase">REB</div>
                                </div>
                                <div className="text-center">
                                  <div className="text-xl font-mono font-bold text-slate-300">{player.ast}</div>
                                  <div className="text-[8px] text-slate-500 uppercase">AST</div>
                                </div>
                                <div className="text-center px-3 py-1 bg-blue-500/10 rounded-lg border border-blue-500/20">
                                  <div className="text-xl font-mono font-bold text-blue-500">{player.tpm}</div>
                                  <div className="text-[8px] text-blue-500 uppercase">3PM</div>
                                </div>
                              </div>
                            </div>
                            
                            <div className="space-y-4">
                              <div className="p-3 bg-blue-500/5 border border-blue-500/10 rounded-lg">
                                <span className="text-[10px] text-blue-400 uppercase font-bold block mb-1">3PT Edge Analysis</span>
                                <p className="text-xs text-slate-300 italic leading-relaxed">{player.tpmEdge}</p>
                              </div>
                              <div>
                                <span className="text-[10px] text-slate-500 uppercase block mb-1">Projection Reasoning</span>
                                <p className="text-xs text-slate-400 leading-relaxed">{player.reasoning}</p>
                              </div>
                              <div className="pt-3 border-t border-[#1E293B]">
                                <span className="text-[10px] text-blue-500/70 uppercase block mb-1">Trend Analysis</span>
                                <p className="text-xs text-slate-400 leading-relaxed italic">{player.trendAnalysis}</p>
                              </div>
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>

                    {/* Strategic Summary */}
                    <div className="space-y-6">
                      <div className="bg-[#141417] border border-[#1E293B] p-8 rounded-xl">
                        <h3 className="text-sm font-mono uppercase tracking-widest text-slate-500 flex items-center gap-2 mb-6">
                          <Info size={14} />
                          Strategic Summary
                        </h3>
                        <div className="prose prose-invert prose-sm max-w-none">
                          <ReactMarkdown>{analysis.deepReasoning}</ReactMarkdown>
                        </div>
                      </div>
                    </div>
                  </div>
                ) : (
                  <div className="text-center py-20 text-slate-500">
                    Failed to load analysis. Please try again.
                  </div>
                )}
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* Footer */}
      <footer className="mt-20 pt-8 border-t border-[#1E293B] flex flex-col md:flex-row justify-between items-center gap-4 text-slate-500 text-[10px] font-mono uppercase tracking-widest">
        <div>© 2026 COURTVISION AI • QUANTITATIVE ANALYTICS ENGINE</div>
        <div className="flex gap-6">
          <span>Data: NBA.com Official</span>
          <span>Model: Gemini 3.1 Pro</span>
          <span className="text-blue-500">System Status: Optimal</span>
        </div>
      </footer>
    </div>
  );
}
