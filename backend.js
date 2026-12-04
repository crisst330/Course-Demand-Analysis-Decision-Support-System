import express from "express";
import process from "process";

// This is the backend JavaScript file
console.log("Initializing the backend...");

const app = express();

// Checks if there is an .env.PORT variable (which is set by hosting providers like Heroku) and uses it, 
// otherwise defaults to 3000.
const PORT = process.env.PORT || 3000;

// Serve static files from the "frontend" directory. This allows the frontend files (HTML, CSS, JS) to be served directly by the Express server.
app.use(express.static("frontend"));

// Test API route to ensure the backend is working. When you visit http://localhost:3000/ in your browser, it will respond with "Hello, World!".
app.get("/", (req, res) => {
  res.send("Hello, World!");
});

// Start the server and it is called by running `node backend.js` in the terminal.
// Aka, express will listen for incoming requests on the specified PORT and log a message 
// to the console when the server is running.
app.listen(PORT, () => {
  console.log(`Server is running on http://localhost:${PORT}`);
});

