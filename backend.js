import express from "express";
import process from "process";

// This is the backend JavaScript file for the Node-Express-Mongo-ES6 Basic Apartment Listings Application.
console.log("Initializing the backend...");

const app = express();

// Checks if there is an .env.PORT variable (which is set by hosting providers like Heroku) and uses it, 
// otherwise defaults to 3000.
const PORT = process.env.PORT || 3000;

// Middleware function to serve static files from the 'frontend' directory
// app.use(express.static("frontend"));

// Start the server and it is called by running `node backend.js` in the terminal.
// Aka, express will listen for incoming requests on the specified PORT and log a message 
// to the console when the server is running.
app.listen(PORT, () => {
  console.log(`Server is running on http://localhost:${PORT}`);
});

