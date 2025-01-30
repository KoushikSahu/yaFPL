use crate::constants::{FIXTURE_URL, METADATA_URL};
use crate::utils::Utils;
use log::trace;
// TODO: Remove this
use crate::error_handling::FplError;
use crate::types::fixturedetails::FixtureDetails;
use crate::types::metadata::Metadata;
use serde_json::Value;

pub struct FplApi {}

impl FplApi {
    pub async fn get_metadata() -> Result<Metadata, FplError> {
        trace!("Fetching FPL metadata");
        let response = reqwest::get(METADATA_URL)
            .await
            .map_err(|e| FplError::APICallFailed(e.to_string()))?;
        let metadata_text = response
            .text()
            .await
            .map_err(|e| FplError::APICallFailed(e.to_string()))?;
        let metadata: Metadata = serde_json::from_str(&metadata_text).map_err(|e| {
            FplError::APICallFailed(Utils::get_detailed_serde_errormsg(&e, &metadata_text))
        })?;
        Ok(metadata)
    }

    pub async fn get_fixtures(gameweek: u8) -> Result<Vec<FixtureDetails>, FplError> {
        trace!("Fetching FPL metadata");
        let url: String = FIXTURE_URL.to_string() + &gameweek.to_string();
        let response = reqwest::get(url)
            .await
            .map_err(|e| FplError::APICallFailed(e.to_string()))?;
        let fixtures_text = response
            .text()
            .await
            .map_err(|e| FplError::APICallFailed(e.to_string()))?;
        let fixtures: Vec<FixtureDetails> = serde_json::from_str(&fixtures_text).map_err(|e| {
            FplError::APICallFailed(Utils::get_detailed_serde_errormsg(&e, &fixtures_text))
        })?;
        Ok(fixtures)
    }
}
