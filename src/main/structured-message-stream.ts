// Preview only. The final schema-validated response remains authoritative.
export class StructuredMessageStream {
  private depth = 0;
  private state: "key" | "colon" | "value" | "after" = "key";
  private role: "key" | "message" | "ignored" | undefined;
  private key = "";
  private token = "";
  private escaped = false;
  private unicode: string | undefined;
  private message = "";
  private emitted = 0;
  private finished = false;
  private failed = false;

  push(chunk: string): string {
    if (this.finished || this.failed) return "";
    for (const character of chunk) {
      if (this.role) {
        if (this.unicode !== undefined) {
          if (!/^[0-9a-f]$/i.test(character)) { this.failed = true; break; }
          this.unicode += character;
          if (this.unicode.length === 4) {
            this.append(String.fromCharCode(parseInt(this.unicode, 16)));
            this.unicode = undefined;
          }
        } else if (this.escaped) {
          this.escaped = false;
          if (character === "u") this.unicode = "";
          else {
            const decoded = ({ '"': '"', "\\": "\\", "/": "/", b: "\b", f: "\f", n: "\n", r: "\r", t: "\t" } as Record<string, string>)[character];
            if (decoded === undefined) { this.failed = true; break; }
            this.append(decoded);
          }
        } else if (character === "\\") {
          this.escaped = true;
        } else if (character === '"') {
          if (this.role === "key") {
            this.key = this.token;
            this.state = "colon";
          } else if (this.role === "message") {
            this.finished = true;
          } else if (this.depth === 1) this.state = "after";
          this.role = undefined;
          if (this.finished) break;
        } else if (character.charCodeAt(0) < 32) {
          this.failed = true;
          break;
        } else this.append(character);
        if (this.failed) break;
        continue;
      }
      if (/\s/.test(character)) continue;
      if (this.depth === 0) {
        if (character !== "{") { this.failed = true; break; }
        this.depth = 1;
      } else if (this.depth > 1) {
        if (character === '"') this.role = "ignored";
        else if (character === "{" || character === "[") this.depth += 1;
        else if (character === "}" || character === "]") this.depth -= 1;
      } else if (this.state === "key") {
        if (character === '"') { this.role = "key"; this.token = ""; }
        else { this.failed = true; break; }
      } else if (this.state === "colon") {
        if (character !== ":") { this.failed = true; break; }
        this.state = "value";
      } else if (this.state === "value") {
        this.state = "after";
        if (character === '"') this.role = this.key === "message" ? "message" : "ignored";
        else if (this.key === "message") { this.failed = true; break; }
        else if (character === "{" || character === "[") this.depth += 1;
      } else if (character === ",") this.state = "key";
      else if (character === "}") { this.finished = true; break; }
    }
    const end = /[\uD800-\uDBFF]$/.test(this.message) ? this.message.length - 1 : this.message.length;
    const delta = this.message.slice(this.emitted, end);
    this.emitted = end;
    return this.failed ? "" : delta;
  }

  private append(character: string): void {
    if (this.role === "message") {
      this.message += character;
      if (this.message.length > 16_000) this.failed = true;
    } else if (this.role === "key") {
      this.token += character;
      if (this.token.length > 128) this.failed = true;
    }
  }
}
