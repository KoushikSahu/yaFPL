use crate::types::fixture::Fixture;
use crate::types::player::Player;
use crate::types::positions::PostionMetadata;
use crate::types::team::Team;
use serde::{Deserialize, Serialize};

#[derive(Serialize, Deserialize, Debug)]
pub struct Metadata {
    #[serde(rename(deserialize = "elements"))]
    pub players: Vec<Player>,
    #[serde(rename(deserialize = "events"))]
    pub fixtures: Vec<Fixture>,
    #[serde(rename(deserialize = "element_types"))]
    pub positions: Vec<PostionMetadata>,
    pub teams: Vec<Team>,
}
