HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(os.path.dirname(os.path.dirname(os.path.dirname(HERE))), 'tools'))
import workspace  # noqa: E402
W = workspace.use(__file__)
import render as R  # noqa: E402

# outboard ends of the arms + the knuckle, tight crops
R.render('k_uca_out_front.png', ['uca'], 'front', span=260, centre=(-30, -630, 400))
R.render('k_uca_out_side.png', ['uca'], 'side', span=260, centre=(-30, -630, 400))
R.render('k_lca_out_front.png', ['lca'], 'front', span=260, centre=(-220, -730, -90))
R.render('k_lca_out_side.png', ['lca'], 'side', span=260, centre=(-220, -730, -90))
R.render('k_knu_front.png', ['knuckle'], 'front', span=520, centre=(-30, -690, 120))
R.render('k_knu_side.png', ['knuckle'], 'side', span=520, centre=(-30, -690, 120))
R.render('k_knu_iso.png', ['knuckle'], 'iso', span=520, centre=(-30, -690, 120))
R.render('k_asm_front.png', ['uca', 'lca', 'knuckle', 'trod_end'], 'front', span=900, centre=(-60, -620, 150))
R.render('k_asm_side.png', ['uca', 'lca', 'knuckle', 'trod_end'], 'side', span=900, centre=(-60, -620, 150))
R.render('k_asm_iso.png', ['uca', 'lca', 'knuckle', 'trod_end'], 'iso', span=900, centre=(-60, -620, 150))
