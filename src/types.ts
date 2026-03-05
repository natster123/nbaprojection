export interface Team {
  id: number;
  abbreviation: string;
  city: string;
  conference: string;
  division: string;
  full_name: string;
  name: string;
}

export interface Game {
  id: number;
  date: string;
  home_team: Team;
  visitor_team: Team;
  home_team_score: number;
  visitor_team_score: number;
  period: number;
  status: string;
  time: string;
  postseason: boolean;
  season: number;
}

export interface PlayerProjection {
  name: string;
  team: string;
  pts: number;
  reb: number;
  ast: number;
  tpm: number; // 3P Made
  tpmEdge: string; // Reasoning for the 3PT edge
  reasoning: string;
  trendAnalysis: string;
}

export interface Analysis {
  winProbability: { home: number; away: number };
  projectedScore: { home: number; away: number };
  paceAdjustment: string;
  teamAnalysis: {
    home: { 
      offensiveScheme: string;
      defensiveScheme: string; 
      failurePoint: string;
      advancedMetrics: { label: string; value: string }[];
    };
    away: { 
      offensiveScheme: string;
      defensiveScheme: string; 
      failurePoint: string;
      advancedMetrics: { label: string; value: string }[];
    };
  };
  playerProjections: PlayerProjection[];
  hiddenEdges: string[];
  patternRecognition: { title: string; observation: string; confidence: string }[];
  advancedMetrics: {
    label: string;
    value: string;
    description: string;
  }[];
  injuryReport: {
    team: string;
    player: string;
    status: string;
    impact: string;
  }[];
  fanDuelEdges: {
    player: string;
    market: string;
    line: number;
    projection: number;
    delta: number;
    reasoning: string;
  }[];
  deepReasoning: string;
}
