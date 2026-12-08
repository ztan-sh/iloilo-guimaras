const mongoose = require("mongoose");

// How long one connection attempt may take to find a MongoDB server before it
// is retried. Without this the driver waits 30 seconds per attempt.
const SERVER_SELECTION_TIMEOUT_MS = 10000;
const MAX_ATTEMPTS = 5;

const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

// Resolves once MongoDB is connected. The server only starts accepting
// requests after this, so the first sign-in after a cold start waits for a
// ready database instead of failing after Mongoose's 10-second buffer and
// making the passenger try again. A short outage is retried instead of
// exiting (which made the host restart the whole service from scratch).
const connectDB = async () => {
    for (let attempt = 1; ; attempt += 1) {
        try {
            const conn = await mongoose.connect(process.env.MONGO_URI, {
                serverSelectionTimeoutMS: SERVER_SELECTION_TIMEOUT_MS
            });

            console.log("MongoDB Connected!");
            console.log("Host:", conn.connection.host);
            console.log("Database:", conn.connection.name);
            return conn;
        } catch (error) {
            console.error(
                `MongoDB Connection Error (attempt ${attempt} of ${MAX_ATTEMPTS}): ${error.message}`
            );

            if (attempt >= MAX_ATTEMPTS) {
                process.exit(1);
            }

            await wait(Math.min(2000 * attempt, 10000));
        }
    }
};

module.exports = connectDB;
