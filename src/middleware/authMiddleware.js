const UserModel = require("../models/UserModel");

function getHomeUrl(user) {
    return user.role === "admin" ? "/admin" : "/";
}

async function loadCurrentUser(req, res, next) {
    res.locals.currentUser = null;

    try {
        const userId = req.session.userId;

        if (!userId) {
            return next();
        }

        // Đọc lại quyền và trạng thái từ database mỗi request.
        const user = await UserModel.findSessionUser(userId);

        if (!user || user.status !== "active" || String(req.session.sessionVersion) !== String(user.session_version)) {
            return req.session.destroy(error => {
                if (error) {
                    return next(error);
                }

                res.clearCookie("shop.sid", { path: "/" });

                return res.redirect("/login");
            });
        }

        res.locals.currentUser = {
            id: user.id,
            fullName: user.full_name,
            email: user.email,
            role: user.role
        };

        return next();
    } catch (error) {
        return next(error);
    }
}

function requireLogin(req, res, next) {
    if (!res.locals.currentUser) {
        return res.redirect("/login");
    }

    return next();
}

function requireAdmin(req, res, next) {
    if (!res.locals.currentUser) {
        if (req.accepts("json") || req.get("X-Requested-With") === "XMLHttpRequest") {
            return res.status(401).json({ success: false, message: "Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại." });
        }
        return res.redirect("/login");
    }

    if (res.locals.currentUser.role !== "admin") {
        if (req.accepts("json") || req.get("X-Requested-With") === "XMLHttpRequest") {
            return res.status(403).json({ success: false, message: "Bạn không có quyền thực hiện thao tác quản trị." });
        }
        return res.status(403).send(
            "Bạn không có quyền truy cập chức năng quản trị."
        );
    }

    return next();
}

function guestOnly(req, res, next) {
    if (res.locals.currentUser) {
        return res.redirect(getHomeUrl(res.locals.currentUser));
    }

    return next();
}

module.exports = {
    getHomeUrl,
    loadCurrentUser,
    requireLogin,
    requireAdmin,
    guestOnly
};
