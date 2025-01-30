use crate::types::fixture::Fixture;

pub struct Utils {}

impl Utils {
    pub fn get_current_gameweek(fixtures: &Vec<Fixture>) -> Option<u8> {
        for fixture in fixtures {
            if fixture.is_next {
                return Some(fixture.gameweek);
            }
        }
        None
    }

    pub fn get_detailed_serde_errormsg(e: &serde_json::Error, metadata_text: &str) -> String {
        let line = e.line();
        let column = e.column();
        let text_lines = metadata_text.lines().collect::<Vec<&str>>();
        format!(
            "{}: {}",
            e.to_string(),
            &text_lines[line - 1]
                [(column - 50).max(0)..(column + 50).min(text_lines[line - 1].len())]
        )
    }
}
