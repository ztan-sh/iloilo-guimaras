const mongoose = require("mongoose");

// router.param("id", validateObjectIdParam): a malformed id is a client error
// (400), not a server crash (500) from a failed Mongo cast.
const validateObjectIdParam = (req, res, next, value) => {
    if (!mongoose.Types.ObjectId.isValid(String(value || ""))) {
        return res.status(400).json({ success: false, message: "Invalid record id." });
    }
    return next();
};

module.exports = validateObjectIdParam;
