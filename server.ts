import express from "express";
import { createServer as createViteServer } from "vite";
import axios from "axios";
import { GoogleGenAI } from "@google/genai";
import dotenv from "dotenv";

dotenv.config();

const app = express();
const PORT = 3000;

app.use(express.json());

// NBA Stats Headers to mimic official requests
const NBA_HEADERS = {
  "Host": "stats.nba.com",
  "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:72.0) Gecko/20100101 Firefox/72.0",
  "Accept": "application/json, text/plain, */*",
  "Accept-Language": "en-US,en;q=0.5",
  "Accept-Encoding": "gzip, deflate, br",
  "x-nba-stats-origin": "stats",
  "x-nba-stats-token": "true",
  "Connection": "keep-alive",
  "Referer": "https://stats.nba.com/",
  "Pragma": "no-cache",
  "Cache-Control": "no-cache",
};

// Helper for retrying requests
async function fetchWithRetry(url: string, headers: any, retries = 2) {
  for (let i = 0; i <= retries; i++) {
    try {
      return await axios.get(url, { headers, timeout: 15000 });
    } catch (err) {
      if (i === retries) throw err;
      console.warn(`Retry ${i + 1} for ${url}`);
      await new Promise(resolve => setTimeout(resolve, 1000 * (i + 1)));
    }
  }
}

// --- API Routes ---

// 1. Get Slate for a specific date
app.get("/api/games", async (req, res) => {
  const { date } = req.query; // Expected format: YYYY-MM-DD
  
  try {
    // If no date, default to today's live scoreboard (most reliable for live scores)
    if (!date) {
      const cdnUrl = "https://cdn.nba.com/static/json/liveData/scoreboard/todaysScoreboard_00.json";
      const cdnRes = await axios.get(cdnUrl, { timeout: 15000 });
      const games = cdnRes.data.scoreboard.games;
      
      const transformedGames = games.map((g: any) => ({
        id: g.gameId,
        date: g.gameTimeUTC,
        status: g.gameStatusText,
        home_team: { 
          id: g.homeTeam.teamId,
          abbreviation: g.homeTeam.teamAbbreviation, 
          full_name: `${g.homeTeam.teamCity} ${g.homeTeam.teamName}`, 
          name: g.homeTeam.teamName 
        },
        visitor_team: { 
          id: g.awayTeam.teamId,
          abbreviation: g.awayTeam.teamAbbreviation, 
          full_name: `${g.awayTeam.teamCity} ${g.awayTeam.teamName}`, 
          name: g.awayTeam.teamName 
        },
        home_team_score: g.homeTeam.score,
        visitor_team_score: g.awayTeam.score,
      }));
      return res.json(transformedGames);
    }

    // If a specific date is requested, use stats.nba.com scoreboardv2
    // Format date for NBA Stats (MM/DD/YYYY)
    const [year, month, day] = (date as string).split("-");
    const formattedDate = `${month}/${day}/${year}`;
    
    const statsUrl = `https://stats.nba.com/stats/scoreboardv2?DayOffset=0&LeagueID=00&gameDate=${formattedDate}`;
    const statsRes = await fetchWithRetry(statsUrl, NBA_HEADERS) as any;
    
    // ScoreboardV2 returns multiple resultSets. 
    // Index 0 is 'GameHeader', Index 1 is 'LineScore'
    const gameHeader = statsRes.data.resultSets[0];
    const lineScore = statsRes.data.resultSets[1];
    
    const headerRows = gameHeader.rowSet;
    const headerCols = gameHeader.headers;
    
    const scoreRows = lineScore.rowSet;
    const scoreCols = lineScore.headers;

    const transformedGames = headerRows.map((row: any) => {
      const g: any = {};
      headerCols.forEach((col: string, i: number) => g[col] = row[i]);
      
      // Find scores in LineScore
      const homeScoreRow = scoreRows.find((s: any) => s[scoreCols.indexOf("TEAM_ID")] === g.HOME_TEAM_ID && s[scoreCols.indexOf("GAME_ID")] === g.GAME_ID);
      const visitorScoreRow = scoreRows.find((s: any) => s[scoreCols.indexOf("TEAM_ID")] === g.VISITOR_TEAM_ID && s[scoreCols.indexOf("GAME_ID")] === g.GAME_ID);
      
      // Note: ScoreboardV2 doesn't give full team names easily in GameHeader.
      // We'll use a simple mapping or just the IDs if needed, but let's try to get them from LineScore
      const homeTeamName = homeScoreRow ? homeScoreRow[scoreCols.indexOf("TEAM_NAME")] : "Home Team";
      const visitorTeamName = visitorScoreRow ? visitorScoreRow[scoreCols.indexOf("TEAM_NAME")] : "Away Team";
      const homeTeamAbbr = homeScoreRow ? homeScoreRow[scoreCols.indexOf("TEAM_ABBREVIATION")] : "";
      const visitorTeamAbbr = visitorScoreRow ? visitorScoreRow[scoreCols.indexOf("TEAM_ABBREVIATION")] : "";

      return {
        id: g.GAME_ID,
        date: g.GAME_DATE_EST,
        status: g.GAME_STATUS_TEXT,
        home_team: { 
          id: g.HOME_TEAM_ID,
          abbreviation: homeTeamAbbr,
          full_name: `${homeTeamName}`, 
          name: homeTeamName 
        },
        visitor_team: { 
          id: g.VISITOR_TEAM_ID,
          abbreviation: visitorTeamAbbr,
          full_name: `${visitorTeamName}`, 
          name: visitorTeamName 
        },
        home_team_score: homeScoreRow ? homeScoreRow[scoreCols.indexOf("PTS")] : 0,
        visitor_team_score: visitorScoreRow ? visitorScoreRow[scoreCols.indexOf("PTS")] : 0,
      };
    });

    res.json(transformedGames);
  } catch (error) {
    console.error("Error fetching games:", error);
    // Fallback to empty array if API fails for a specific date
    res.json([]);
  }
});

// 2. Get Team Roster (Official NBA Stats)
app.get("/api/roster/:teamId", async (req, res) => {
  const { teamId } = req.params;
  try {
    const url = `https://stats.nba.com/stats/commonteamroster?LeagueID=00&Season=2025-26&TeamID=${teamId}`;
    const response = await fetchWithRetry(url, NBA_HEADERS) as any;
    
    // Transform roster data
    const headers = response.data.resultSets[0].headers;
    const rowSet = response.data.resultSets[0].rowSet;
    
    const roster = rowSet.map((row: any) => {
      const player: any = {};
      headers.forEach((h: string, i: number) => {
        player[h.toLowerCase()] = row[i];
      });
      return player;
    });
    
    res.json(roster);
  } catch (error) {
    console.error(`Error fetching roster for team ${teamId}:`, error);
    res.status(500).json({ error: "Failed to fetch roster" });
  }
});

// 3. Get Sportsbook Odds (FanDuel)
app.get("/api/odds", async (req, res) => {
  try {
    const apiKey = "543c93b0bebc873f97f40795ced03f917ca2b686291496fb44160c9efa03f5d9";
    const url = `https://api.odds-api.io/v3/events?apiKey=${apiKey}&sport=basketball`;
    const response = await axios.get(url, { timeout: 10000 });
    res.json(response.data);
  } catch (error) {
    console.error("Error fetching odds:", error);
    res.status(500).json({ error: "Failed to fetch odds" });
  }
});

// --- Vite Middleware ---
async function startServer() {
  if (process.env.NODE_ENV !== "production") {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  }

  app.listen(PORT, "0.0.0.0", () => {
    console.log(`Server running on http://localhost:${PORT}`);
  });
}

startServer();
