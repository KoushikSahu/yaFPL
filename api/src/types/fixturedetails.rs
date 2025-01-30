use serde::{Deserialize, Serialize};

#[derive(Serialize, Deserialize, Debug)]
pub struct FixtureDetails {
    pub id: u32,
    pub started: bool,
    pub finished: bool,
    #[serde(rename(deserialize = "event"))]
    pub gameweek: u8,
    pub kickoff_time: String,
    pub team_h: u8,
    pub team_a: u8,
    pub team_h_difficulty: u8,
    pub team_a_difficulty: u8,
}
