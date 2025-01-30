#[macro_use]
extern crate rocket;

mod constants;
mod error_handling;
mod fpl_api;
mod types;
mod utils;

use fpl_api::FplApi;
use log::error;
use rocket::http::Status;
use rocket::response::{content, status};
use utils::Utils;

#[get("/metadata")]
async fn get_metadata() -> status::Custom<content::RawJson<String>> {
    let metadata = FplApi::get_metadata()
        .await
        .map_err(|e| {
            error!("Error: {}", e);
            status::Custom(Status::InternalServerError, e.to_string())
        })
        .unwrap();
    let serialized_metadata = serde_json::to_string(&metadata).unwrap();
    status::Custom(Status::Ok, content::RawJson(serialized_metadata))
}

#[get("/fixtures")]
async fn get_current_gameweek_fixtures() -> status::Custom<content::RawJson<String>> {
    let metadata = FplApi::get_metadata()
        .await
        .map_err(|e| {
            error!("Error: {}", e);
            status::Custom(Status::InternalServerError, e.to_string())
        })
        .unwrap();
    let gameweek = Utils::get_current_gameweek(&metadata.fixtures).unwrap_or(1);
    let fixtures = FplApi::get_fixtures(gameweek)
        .await
        .map_err(|e| {
            error!("Error: {}", e);
            status::Custom(Status::InternalServerError, e.to_string())
        })
        .unwrap();
    let serialized_fixtures = serde_json::to_string(&fixtures).unwrap();
    status::Custom(Status::Ok, content::RawJson(serialized_fixtures))
}

#[get("/fixtures/<gameweek>")]
async fn get_fixtures(gameweek: u8) -> status::Custom<content::RawJson<String>> {
    let fixtures = FplApi::get_fixtures(gameweek)
        .await
        .map_err(|e| {
            error!("Error: {}", e);
            status::Custom(Status::InternalServerError, e.to_string())
        })
        .unwrap();
    let serialized_fixtures = serde_json::to_string(&fixtures).unwrap();
    status::Custom(Status::Ok, content::RawJson(serialized_fixtures))
}

#[launch]
fn rocket() -> _ {
    rocket::build().mount(
        "/",
        routes![get_metadata, get_current_gameweek_fixtures, get_fixtures],
    )
}
