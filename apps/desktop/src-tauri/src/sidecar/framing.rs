use tokio::io::{AsyncBufRead, AsyncBufReadExt};

/// The longest stdout line accepted from the sidecar. Real messages are far smaller; the cap only
/// keeps a runaway sidecar from growing one line until the shell runs out of memory.
pub const MAX_LINE_BYTES: usize = 16 * 1024 * 1024;

#[derive(Debug, PartialEq, Eq)]
pub enum WireLine {
    /// One complete line, without its newline (a trailing `\r` is stripped too).
    Line(String),
    /// A line over the cap was skipped; carries the number of bytes dropped.
    Oversized(usize),
    /// The stream closed.
    Eof,
}

/// Read one line, never holding more than `max_bytes` of it in memory. An oversized line is
/// skipped up to its newline so the next read starts on a fresh message.
pub async fn read_capped_line<R>(reader: &mut R, max_bytes: usize) -> std::io::Result<WireLine>
where
    R: AsyncBufRead + Unpin,
{
    let mut line: Vec<u8> = Vec::new();
    let mut dropped: Option<usize> = None;
    loop {
        let available = reader.fill_buf().await?;
        if available.is_empty() {
            return Ok(match dropped {
                Some(bytes) => WireLine::Oversized(bytes),
                None if line.is_empty() => WireLine::Eof,
                None => WireLine::Line(finish(&line)),
            });
        }
        let newline = available.iter().position(|&byte| byte == b'\n');
        let take = newline.unwrap_or(available.len());
        match dropped.as_mut() {
            Some(bytes) => *bytes += take,
            None if line.len() + take > max_bytes => dropped = Some(line.len() + take),
            None => line.extend_from_slice(&available[..take]),
        }
        if dropped.is_some() {
            line.clear();
        }
        let consumed = take + usize::from(newline.is_some());
        reader.consume(consumed);
        if newline.is_some() {
            return Ok(match dropped {
                Some(bytes) => WireLine::Oversized(bytes),
                None => WireLine::Line(finish(&line)),
            });
        }
    }
}

fn finish(bytes: &[u8]) -> String {
    let mut text = String::from_utf8_lossy(bytes).into_owned();
    if text.ends_with('\r') {
        text.pop();
    }
    text
}

#[cfg(test)]
mod tests {
    use super::*;
    use tokio::io::BufReader;

    async fn lines(input: &[u8], max: usize) -> Vec<WireLine> {
        let mut reader = BufReader::with_capacity(4, input);
        let mut out = Vec::new();
        loop {
            let line = read_capped_line(&mut reader, max).await.unwrap();
            let eof = line == WireLine::Eof;
            out.push(line);
            if eof {
                return out;
            }
        }
    }

    #[tokio::test]
    async fn splits_lines_across_small_reads_and_strips_crlf() {
        assert_eq!(
            lines(b"hello world\r\nsecond\nlast", 64).await,
            vec![
                WireLine::Line("hello world".into()),
                WireLine::Line("second".into()),
                WireLine::Line("last".into()),
                WireLine::Eof,
            ]
        );
    }

    #[tokio::test]
    async fn skips_an_oversized_line_and_recovers() {
        assert_eq!(
            lines(b"0123456789abcdef\nok\n", 8).await,
            vec![
                WireLine::Oversized(16),
                WireLine::Line("ok".into()),
                WireLine::Eof
            ]
        );
    }
}
