use serde::{Deserialize, Serialize};

#[derive(Serialize, Deserialize, Debug)]
pub struct Fixture {
    #[serde(rename(deserialize = "id"))]
    pub gameweek: u8,
    pub deadline_time: String,
    pub is_current: bool,
    pub is_next: bool,
    pub is_previous: bool,
    pub finished: bool,
}
