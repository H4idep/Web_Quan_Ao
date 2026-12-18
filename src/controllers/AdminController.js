const AdminModel = require("../models/AdminModel");
const productFashionAttributes = require("../utils/productFashionAttributes");

const {
    text,
    validId,
    validateCategory,
    validateProduct
} = require("../validators/adminValidator");

const config = {
    categories: {
        label: "Danh mục",
        singular: "danh mục"
    },
    products: {
        label: "Sản phẩm",
        singular: "sản phẩm"
    }
};

function redirectWithFlash(req, res, next, url, type, message) {
    req.session.adminFlash = { type, message };

    req.session.save(error => {
        if (error) {
            return next(error);
        }

        return res.redirect(url);
    });
}

async function renderForm(res, kind, item, errors = {}, status = 200) {
    if (kind === "products" && item.id) {
        item = { ...await productFashionAttributes.get(item.id), ...item };
    }
    const categories = kind === "products"
        ? await AdminModel.categoryOptions()
        : [];

    if (kind === "products" && !Array.isArray(item.variants)) {
        item.variants = item.id
            ? await AdminModel.findProductVariants(item.id)
            : [];
    }

    const parentCategories = kind === "categories"
        ? await AdminModel.parentOptions()
        : [];

    return res.status(status).render("admin/form", {
        title: `${item.id ? "Sửa" : "Thêm"} ${config[kind].singular}`,
        active: kind,
        kind,
        label: config[kind].label,
        item,
        errors,
        categories,
        parentCategories
    });
}

const AdminController = {
    async dashboard(req, res, next) {
        try {
            const stats = await AdminModel.dashboard();

            return res.render("admin/dashboard", {
                title: "Tổng quan",
                active: "dashboard",
                stats
            });
        } catch (error) {
            return next(error);
        }
    },

    list(kind) {
        return async (req, res, next) => {
            try {
                const q = text(req.query.q).slice(0, 100);
                const rawCategory = text(req.query.categoryId);
                let categoryId = null;
                let categories = [];
                if (kind === "products") {
                    categories = await AdminModel.categoryOptions();
                    if (rawCategory) {
                        if (!validId(rawCategory)) return res.status(400).send("Danh mục không hợp lệ.");
                        const found = categories.find(item => String(item.id) === rawCategory);
                        if (!found) return res.status(400).send("Danh mục không tồn tại.");
                        categoryId = rawCategory;
                    }
                }
                const rawPage = text(req.query.page);

                const page = /^[1-9]\d{0,5}$/.test(rawPage)
                    ? Number(rawPage)
                    : 1;

                const result = await AdminModel.list(kind, q, page, categoryId);

                return res.render("admin/list", {
                    title: config[kind].label,
                    active: kind,
                    kind,
                    label: config[kind].label,
                    q,
                    categories,
                    categoryId: categoryId || "",
                    ...result
                });
            } catch (error) {
                return next(error);
            }
        };
    },

    createForm(kind) {
        return async (req, res, next) => {
            try {
                return await renderForm(res, kind, {
                    name: "",
                    description: "",
                    parent_id: "",
                    category_id: "",
                    price: "",
                    stock: "0",
                    image_url: "",
                    garment_type: "",
                    fashion_gender: "",
                    seasons: "",
                    styles: "",
                    occasions: "",
                    material: "",
                    thickness: "",
                    warmth: "",
                    breathability: "",
                    variants: []
                });
            } catch (error) {
                return next(error);
            }
        };
    },

    editForm(kind) {
        return async (req, res, next) => {
            try {
                if (!validId(req.params.id)) {
                    return res.status(400).send("Mã dữ liệu không hợp lệ.");
                }

                const item = await AdminModel.find(kind, req.params.id);

                if (!item) {
                    return res.status(404).send("Dữ liệu không tồn tại.");
                }

                return await renderForm(res, kind, item);
            } catch (error) {
                return next(error);
            }
        };
    },

    save(kind) {
        return async (req, res, next) => {
            const id = req.params.id || null;
            let data = {};

            try {
                if (id && !validId(id)) {
                    return res.status(400).send("Mã dữ liệu không hợp lệ.");
                }

                const validation = kind === "products"
                    ? validateProduct(req.body)
                    : validateCategory(req.body);

                data = validation.data;
                const errors = validation.errors;

                let existing = null;

                if (id) {
                    existing = await AdminModel.find(kind, id);

                    if (!existing) {
                        return res.status(404).send("Dữ liệu không còn tồn tại.");
                    }
                }

                const rootCategories = await AdminModel.parentOptions();

                if (kind === "categories") {
                    data.parent_id = text(req.body.parent_id);

                    const isProtectedRoot = existing && rootCategories.some(
                        root => String(root.id) === String(existing.id)
                    );

                    if (isProtectedRoot) {
                        errors.name = "Nam và Nữ là nhóm gốc, không chỉnh sửa tại đây.";
                    }

                    if (!validId(data.parent_id)) {
                        errors.parent_id = "Vui lòng chọn nhóm Nam hoặc Nữ.";
                    } else {
                        const parent = rootCategories.find(
                            root => String(root.id) === String(data.parent_id)
                        );

                        if (!parent) {
                            errors.parent_id = "Nhóm cha phải là Nam hoặc Nữ.";
                        }

                        if (id && String(id) === String(data.parent_id)) {
                            errors.parent_id = "Danh mục không thể là cha của chính nó.";
                        }
                    }

                    if (id && await AdminModel.hasChildren(id)) {
                        errors.parent_id =
                            "Danh mục đang có danh mục con, không thể chuyển thành danh mục con.";
                    }
                }

                if (kind === "products" && !errors.category_id) {
                    const category = await AdminModel.find(
                        "categories",
                        data.category_id
                    );

                    const belongsToRoot = category && rootCategories.some(
                        root => String(root.id) === String(category.parent_id)
                    );

                    if (!category) {
                        errors.category_id = "Danh mục không còn tồn tại.";
                    } else if (!belongsToRoot) {
                        errors.category_id =
                            "Hãy chọn danh mục con thuộc Nam hoặc Nữ.";
                    }
                }

                if (Object.keys(errors).length > 0) {
                    return await renderForm(
                        res,
                        kind,
                        { ...data, id },
                        errors,
                        400
                    );
                }

                if (kind === "categories") {
                    await AdminModel.saveCategory(id, data);
                } else {
                    await AdminModel.saveProduct(id, data);
                }

                return redirectWithFlash(
                    req,
                    res,
                    next,
                    `/admin/${kind}`,
                    "success",
                    `${id ? "Cập nhật" : "Thêm"} ${config[kind].singular} thành công.`
                );
            } catch (error) {
                let formErrors = null;

                if (error.code === "ER_DUP_ENTRY") {
                    const duplicateVariant = String(error.message).includes(
                        "uq_product_color_size"
                    );
                    formErrors = duplicateVariant
                        ? { variants: "Mỗi tổ hợp màu và size chỉ được khai báo một lần." }
                        : { name: "Tên đã được sử dụng. Vui lòng chọn tên khác." };
                }

                if (error.code === "ER_NO_REFERENCED_ROW_2") {
                    const field = kind === "categories"
                        ? "parent_id"
                        : "category_id";

                    formErrors = {
                        [field]: "Danh mục được chọn không còn tồn tại."
                    };
                }

                if (error.code === "VARIANT_IN_CART") {
                    formErrors = {
                        variants:
                            "Không thể xóa phân loại đang nằm trong giỏ hàng. Dòng đó đã được khôi phục; hãy giữ lại hoặc thử xóa sau khi khách bỏ sản phẩm khỏi giỏ."
                    };
                }

                if (error.code === "INVALID_VARIANT_REFERENCE") {
                    formErrors = {
                        variants:
                            "Có phân loại không thuộc sản phẩm này. Vui lòng tải lại trang và thử lại."
                    };
                }

                if (formErrors) {
                    try {
                        let formData = { ...data, id };

                        if (
                            error.code === "VARIANT_IN_CART" &&
                            id &&
                            Array.isArray(error.variantIds)
                        ) {
                            const referencedVariants =
                                await AdminModel.findProductVariants(id);
                            const submittedIds = new Set(
                                (data.variants || [])
                                    .map(variant => String(variant.id || ""))
                            );
                            formData.variants = [
                                ...(data.variants || []),
                                ...referencedVariants.filter(variant =>
                                    error.variantIds.includes(String(variant.id)) &&
                                    !submittedIds.has(String(variant.id))
                                )
                            ];
                        }

                        return await renderForm(
                            res,
                            kind,
                            formData,
                            formErrors,
                            409
                        );
                    } catch (renderError) {
                        return next(renderError);
                    }
                }

                return next(error);
            }
        };
    },

    remove(kind) {
        return async (req, res, next) => {
            try {
                if (!validId(req.params.id)) {
                    return res.status(400).send("Mã dữ liệu không hợp lệ.");
                }

                if (kind === "categories") {
                    const roots = await AdminModel.parentOptions();

                    const isRoot = roots.some(
                        root => String(root.id) === String(req.params.id)
                    );

                    if (isRoot) {
                        return redirectWithFlash(
                            req,
                            res,
                            next,
                            "/admin/categories",
                            "error",
                            "Không thể xóa hai nhóm gốc Nam và Nữ."
                        );
                    }
                }

                const affected = await AdminModel.remove(kind, req.params.id);

                if (!affected) {
                    return res.status(404).send("Dữ liệu không còn tồn tại.");
                }

                return redirectWithFlash(
                    req,
                    res,
                    next,
                    `/admin/${kind}`,
                    "success",
                    `Đã xóa ${config[kind].singular}.`
                );
            } catch (error) {
                if (error.code === "ER_ROW_IS_REFERENCED_2") {
                    return redirectWithFlash(
                        req,
                        res,
                        next,
                        `/admin/${kind}`,
                        "error",
                        kind === "categories"
                            ? "Không thể xóa danh mục đang chứa sản phẩm hoặc danh mục con."
                            : "Không thể xóa sản phẩm đang được dữ liệu khác tham chiếu."
                    );
                }

                return next(error);
            }
        };
    }
};

module.exports = AdminController;
