use serde::{Deserialize, Serialize};

#[derive(Serialize, Deserialize, Debug)]
pub struct PostionMetadata {
    #[serde(rename(deserialize = "element_count"))]
    pub player_count: u32,
    pub id: u8,
    #[serde(rename(deserialize = "singular_name"))]
    pub name: String,
    #[serde(rename(deserialize = "singular_name_short"))]
    pub short_name: String,
    pub squad_select: u8,
}

pub enum Position {
    Goalkeeper,
    Defender,
    Midfielder,
    Forward,
    None,
}

impl Position {
    pub fn from_id(id: u8) -> Position {
        match id {
            1 => Position::Goalkeeper,
            2 => Position::Defender,
            3 => Position::Midfielder,
            4 => Position::Forward,
            _ => Position::None,
        }
    }
}
