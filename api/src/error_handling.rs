use std::{error::Error, fmt::Display};

#[derive(Debug)]
pub enum FplError {
    APICallFailed(String),
}

impl Display for FplError {
    fn fmt(&self, f: &mut std::fmt::Formatter) -> std::fmt::Result {
        match self {
            FplError::APICallFailed(e) => write!(f, "APICallFailed: {}", e),
        }
    }
}

impl Error for FplError {}
