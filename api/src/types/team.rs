use serde::{Deserialize, Serialize};

#[derive(Serialize, Deserialize, Debug)]
pub struct Team {
    pub id: u32,
    pub code: u32,
    pub name: String,
    pub short_name: String,
    pub position: u8,
    pub strength: u8,
    pub strength_attack_away: u32,
    pub strength_attack_home: u32,
    pub strength_defence_away: u32,
    pub strength_defence_home: u32,
    pub strength_overall_away: u32,
    pub strength_overall_home: u32,
    pub unavailable: bool,
}
