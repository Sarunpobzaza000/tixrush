import { resetData } from "./reset";

// Runs once, after both servers are up
export default function globalSetup() {
  resetData();
}
